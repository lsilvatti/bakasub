import type { JobTranslationSummary } from '../../shared/ipc-contract'

interface FrozenTranslation {
  kind?: string
  preset?: { id?: unknown; name?: unknown; model?: unknown } | null
  targetLang?: unknown
  sourceLang?: unknown
  trackId?: unknown
  externalSubtitle?: { syncRisk?: unknown } | null
}

interface ExtractedFiles {
  extract?: { files?: readonly { trackId?: unknown; language?: unknown }[] }
  /** Language promoted when the job was archived and `extract` was dropped (`jobs/archive.ts`). */
  archived?: { sourceLang?: unknown }
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined)

/**
 * What the job detail shows about how a translation was set up: model, preset and languages, as
 * FROZEN in the spec at creation (editing or deleting the preset later changes nothing here).
 * Every field is optional: specs persisted before a field existed (or malformed ones) simply omit
 * it, and the UI says "not recorded". `undefined` for kinds that do not translate.
 *
 * `artifacts`: a spec without a source language takes the one of the extracted track, the same
 * the translation uses.
 */
export function translationSummary(
  spec: unknown,
  artifacts?: unknown
): JobTranslationSummary | undefined {
  const s = spec as FrozenTranslation | null
  if (s?.kind !== 'translate' && s?.kind !== 'pipeline') return undefined
  const p = s.preset && typeof s.preset === 'object' ? s.preset : undefined
  const model = str(p?.model)
  const presetId = str(p?.id)
  const presetName = str(p?.name)
  const targetLang = str(s.targetLang)
  const sourceLang = str(s.sourceLang) ?? str(trackLanguage(s, artifacts))
  const syncRisk = s.externalSubtitle?.syncRisk as JobTranslationSummary['syncRisk']
  return {
    ...(model ? { model } : {}),
    ...(presetId && presetName ? { preset: { id: presetId, name: presetName } } : {}),
    ...(targetLang ? { targetLang } : {}),
    ...(sourceLang ? { sourceLang } : {}),
    ...(syncRisk ? { syncRisk } : {})
  }
}

function trackLanguage(s: FrozenTranslation, artifacts: unknown): unknown {
  const a = artifacts as ExtractedFiles | null | undefined
  const archived = a?.archived?.sourceLang
  if (s.trackId === undefined) return undefined
  return a?.extract?.files?.find((f) => f.trackId === s.trackId)?.language ?? archived
}
