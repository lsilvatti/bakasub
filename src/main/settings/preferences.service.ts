import { z } from 'zod'
import type { PublicSettings } from '../../shared/ipc-contract'
import { AppError } from '../errors'
import { canonicalTag } from '../media/languages'
import { SETTINGS_SCHEMA, type SettingKey } from './settings-schema'
import type { SettingsService } from './settings.service'

/** Setting keys exposed to the renderer for read/write; internal keys (e.g. model cache) stay excluded. */
export const PUBLIC_SETTING_KEYS = [
  'translation.defaultModel',
  'translation.defaultTargetLang',
  'translation.defaultPresetId',
  'translation.targetLangs',
  'models.favorites',
  'jobs.concurrency',
  'preflight.autoConfirmBelowUsd',
  'tracks.preferredSourceLangs',
  'logs.level',
  'updates.autoCheck',
  'notifications.enabled',
  'notifications.job',
  'notifications.batch',
  'notifications.update',
  'tmdb.inviteDismissed',
  'ui.historyBackdrop',
  'ui.language',
  'output.mode',
  'output.extractNaming',
  'translation.cleanup',
  'llm.rateLimit.freeRpm',
  'llm.rateLimit.paidRpm',
  'llm.rateLimit.freeTier',
  'llm.retry.maxThrottled',
  'llm.retry.maxTransient',
  'llm.retry.baseDelayMs',
  'llm.retry.maxDelayMs',
  'llm.retry.chunkRounds',
  'llm.concurrency.perJob',
  'llm.concurrency.paidMaxInFlight',
  'llm.concurrency.freeMaxInFlight'
] as const satisfies readonly (keyof PublicSettings & SettingKey)[]

type PublicKey = (typeof PUBLIC_SETTING_KEYS)[number]

const PatchSchema = z
  .object(
    Object.fromEntries(PUBLIC_SETTING_KEYS.map((k) => [k, SETTINGS_SCHEMA[k].schema.optional()]))
  )
  .strict()

const canonicalLangs = (tags: readonly string[]): string[] => {
  const out: string[] = []
  for (const tag of tags) {
    const c = canonicalTag(tag)
    if (!c) throw new AppError('INVALID_INPUT', `Invalid language tag: ${tag}`)
    if (!out.includes(c)) out.push(c)
  }
  return out
}

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/**
 * Reads and updates public settings while enforcing cross-key invariants:
 * the default model stays in favorites, the default target language stays in target languages,
 * and the default preset must exist. Enforced in Main so all callers obey the same rules.
 */
export class PreferencesService {
  constructor(
    private readonly d: {
      settings: SettingsService
      presetExists: (id: string) => Promise<boolean>
      /** Called with keys whose values actually changed (e.g. concurrency changes re-kick the queue). */
      onChanged?: (keys: PublicKey[]) => void
    }
  ) {}

  async snapshot(): Promise<PublicSettings> {
    const entries = await Promise.all(
      PUBLIC_SETTING_KEYS.map(async (k) => [k, await this.d.settings.get(k)] as const)
    )
    return Object.fromEntries(entries) as unknown as PublicSettings
  }

  async update(raw: Partial<PublicSettings>): Promise<PublicSettings> {
    const parsed = PatchSchema.safeParse(raw)
    if (!parsed.success) throw new AppError('INVALID_INPUT', parsed.error.message)
    const patch = parsed.data as Partial<PublicSettings>
    const current = await this.snapshot()
    const next: PublicSettings = { ...current, ...patch }

    next['translation.targetLangs'] = canonicalLangs(next['translation.targetLangs'])
    next['tracks.preferredSourceLangs'] = canonicalLangs(next['tracks.preferredSourceLangs'])
    if (next['translation.defaultTargetLang'] !== null)
      next['translation.defaultTargetLang'] = canonicalLangs([
        next['translation.defaultTargetLang']
      ])[0]
    next['models.favorites'] = [...new Set(next['models.favorites'])]

    this.keepDefaultInList(
      next,
      patch,
      'translation.defaultModel',
      'models.favorites',
      'The default model cannot be removed from favorites'
    )
    this.keepDefaultInList(
      next,
      patch,
      'translation.defaultTargetLang',
      'translation.targetLangs',
      'The default target language cannot be removed'
    )

    if (next['llm.retry.baseDelayMs'] > next['llm.retry.maxDelayMs'])
      throw new AppError('SETTINGS_CONFLICT', 'The base retry delay exceeds the maximum delay')

    if (
      'translation.defaultPresetId' in patch &&
      !(await this.d.presetExists(next['translation.defaultPresetId']))
    )
      throw new AppError(
        'PRESET_NOT_FOUND',
        `Preset ${next['translation.defaultPresetId']} not found`
      )

    const changed = PUBLIC_SETTING_KEYS.filter((k) => !same(current[k], next[k]))
    for (const k of changed) await this.d.settings.set(k, next[k] as never)
    if (changed.length > 0) this.d.onChanged?.(changed)
    return next
  }

  /** Resets keys to schema defaults (Settings -> "Restore defaults") under the same invariants. */
  async reset(keys: readonly string[]): Promise<PublicSettings> {
    const unknown = keys.filter((k) => !(PUBLIC_SETTING_KEYS as readonly string[]).includes(k))
    if (unknown.length)
      throw new AppError('INVALID_INPUT', `Unknown settings: ${unknown.join(', ')}`)
    const patch = Object.fromEntries(
      (keys as PublicKey[]).map((k) => [k, SETTINGS_SCHEMA[k].default])
    ) as Partial<PublicSettings>
    return this.update(patch)
  }

  /**
   * Changing the default auto-adds it to the list; removing the current default from the list
   * without changing the default raises a conflict.
   */
  private keepDefaultInList(
    next: PublicSettings,
    patch: Partial<PublicSettings>,
    defaultKey: 'translation.defaultModel' | 'translation.defaultTargetLang',
    listKey: 'models.favorites' | 'translation.targetLangs',
    message: string
  ): void {
    const value = next[defaultKey]
    if (value === null || next[listKey].includes(value)) return
    if (defaultKey in patch) next[listKey] = [...next[listKey], value]
    else throw new AppError('SETTINGS_CONFLICT', message)
  }
}
