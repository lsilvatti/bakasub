import type { Database } from '../database/init'
import { BatchRepository } from '../database/repositories/batch.repository'
import { JobRepository } from '../database/repositories/job.repository'
import { BatchService } from '../batch/batch-service'
import { PresetRepository } from '../database/repositories/preset.repository'
import { SettingsRepository } from '../database/repositories/settings.repository'
import type { LlmLog } from '../llm/llm-session'
import { ModelCatalog } from '../llm/model-catalog'
import { ModelEndpoints, withRouting } from '../llm/model-endpoints'
import { FreeQuota } from '../llm/free-quota'
import { realSleep } from '../llm/llm-session'
import { OpenRouterClient, type KeyInfo } from '../llm/openrouter-client'
import { validateOpenRouterKey } from '../llm/validate-key'
import { RateLimiter } from '../llm/rate-limiter'
import { translateDocument, type RetrySettings } from '../llm/translate-document'
import { Ffmpeg } from '../media/ffmpeg-service'
import { MkvToolnix, type CommandRunner, type ToolResolver } from '../media/mkvtoolnix-service'
import type { JobMemoryService } from '../memory/job-memory.service'
import { PresetService } from '../presets/preset.service'
import type { SecretVault } from '../settings/secret-vault'
import type { MediaContextService } from '../media-context/media-context.service'
import { PreferencesService } from '../settings/preferences.service'
import { SettingsService } from '../settings/settings.service'
import type { JobLogExcerpt, JobProgressEvent } from '../../shared/ipc-contract'
import { StartPreviewService } from '../preflight/start-preview'
import { JobManager } from './job-manager'
import { JobRunner } from './job-runner'
import { resolveJobSpec, type MediaLookupSource } from './job-spec'
import { Preflighter, type PreflightInput } from '../preflight/preflighter'
import type { SubtitleTranslator } from './step-context'

export interface JobModuleOptions {
  readonly db: Database
  readonly memory: JobMemoryService
  readonly vault: SecretVault
  readonly runner: CommandRunner
  readonly tools: ToolResolver
  /** `userData/cache/jobs`. */
  readonly workRoot: string
  readonly emit: (event: JobProgressEvent) => void
  /** Summary of a job's warnings/errors from logs, persisted on completion (see `JobManagerDeps`). */
  readonly logExcerpt?: (jobId: string) => Promise<JobLogExcerpt>
  /** Public setting keys changed by the user (beyond those handled internally by this module). */
  readonly onSettingsChanged?: (keys: readonly string[]) => void
  /** TMDB detail lookup used to populate job media context. */
  readonly mediaContext?: Pick<MediaContextService, 'lookup'>
  readonly log: {
    jobs: {
      info(m: string): void
      warn(m: string, e?: unknown): void
      error(m: string, e?: unknown): void
    }
    llm: LlmLog
  }
}

/**
 * Composition root for the jobs layer (Electron-free): LLM, catalog, presets, mkvtoolnix,
 * ffmpeg, and queue. `main/index.ts` only supplies infrastructure (database, vault, sidecars, IPC).
 */
export function createJobModule(o: JobModuleOptions): {
  jobs: JobManager
  startPreview: StartPreviewService
  presets: PresetService
  mkv: MkvToolnix
  models: ModelCatalog
  settings: SettingsService
  preferences: PreferencesService
  batches: BatchService
  freeQuota: FreeQuota
  validateApiKey: (key: string) => Promise<KeyInfo>
} {
  const settings = new SettingsService(new SettingsRepository(o.db), (key, err) =>
    o.log.jobs.warn(`invalid setting ${key}: ${String(err)}`)
  )
  const client = new OpenRouterClient({ apiKey: () => o.vault.get('openrouter.apiKey') })
  const models = new ModelCatalog(client, settings)
  // Estimation and translation use per-provider pricing and route to the cheapest endpoint.
  const routedModels = withRouting(
    models,
    new ModelEndpoints(client, {
      onError: (id, err) =>
        o.log.jobs.warn(`provider prices for ${id} unavailable; using the catalog price`, err)
    })
  )
  const mkv = new MkvToolnix(o.runner, o.tools)
  // Process-wide limiter: OpenRouter rate limits are per account, not per job.
  const limiter = new RateLimiter({
    config: async () => ({
      freeRpm: await settings.get('llm.rateLimit.freeRpm'),
      paidRpm: await settings.get('llm.rateLimit.paidRpm'),
      freeMaxInFlight: await settings.get('llm.concurrency.freeMaxInFlight'),
      paidMaxInFlight: await settings.get('llm.concurrency.paidMaxInFlight')
    }),
    sleep: realSleep
  })
  const retrySettings = async (): Promise<RetrySettings> => ({
    maxThrottled: await settings.get('llm.retry.maxThrottled'),
    maxTransient: await settings.get('llm.retry.maxTransient'),
    baseDelayMs: await settings.get('llm.retry.baseDelayMs'),
    maxDelayMs: await settings.get('llm.retry.maxDelayMs'),
    chunkRounds: await settings.get('llm.retry.chunkRounds')
  })
  const freeQuota = new FreeQuota({
    keyInfo: (signal) => client.keyInfo(signal),
    tierSetting: () => settings.get('llm.rateLimit.freeTier')
  })
  const lanes = (): Promise<number> => settings.get('llm.concurrency.perJob')
  const preflighter = new Preflighter({
    models: routedModels,
    memory: o.memory,
    freeQuota,
    lanes
  })

  const translator: SubtitleTranslator = {
    translate: (input, opts) =>
      translateDocument(
        {
          doc: input.doc,
          format: input.format,
          preset: {
            model: input.preset.model,
            glossary: input.preset.glossary,
            temperature: input.preset.temperature,
            prompt: input.preset.prompt
          },
          media: input.media,
          mediaScope: input.mediaScope,
          memory: input.memory,
          targetLang: input.targetLang,
          sourceLang: input.sourceLang,
          ...(input.scope ? { scope: input.scope } : {})
        },
        {
          llm: client,
          memory: o.memory,
          models: routedModels,
          log: o.log.llm,
          limiter,
          retrySettings,
          lanes
        },
        opts
      )
  }

  // Late-bound refs to break the cycle between `presets` (in-use check) and `jobs` (preset lookup).
  let jobsRef: JobManager | null = null
  let batchesRef: BatchService | null = null
  const presets = new PresetService(new PresetRepository(o.db), {
    isInUse: (id) => jobsRef?.isPresetInUse(id) ?? false
  })
  const presetSource = {
    get: (id: string) => presets.get(id),
    defaults: async () => ({
      presetId: await settings.get('translation.defaultPresetId'),
      model: await settings.get('translation.defaultModel'),
      targetLang: await settings.get('translation.defaultTargetLang')
    })
  }
  const media: MediaLookupSource | undefined = o.mediaContext
    ? {
        lookup: (ref, ep) => o.mediaContext!.lookup(ref, ep),
        onError: (err) =>
          o.log.jobs.warn('media context lookup failed; the job continues without it', err)
      }
    : undefined
  const preflightDeps = {
    run: (input: PreflightInput, signal?: AbortSignal) => preflighter.run(input, signal),
    autoConfirmBelowUsd: () => settings.get('preflight.autoConfirmBelowUsd')
  }
  const startPreview = new StartPreviewService({
    resolve: (request) => resolveJobSpec(request, presetSource, media),
    preflight: preflightDeps,
    log: o.log.jobs
  })
  const batchRepo = new BatchRepository(o.db)
  const jobs = new JobManager({
    repo: new JobRepository(o.db),
    batches: batchRepo,
    runner: new JobRunner({
      mkv,
      ffmpeg: new Ffmpeg(o.runner, o.tools),
      translator,
      preflight: preflightDeps,
      log: o.log.jobs
    }),
    presets: presetSource,
    ...(media ? { media } : {}),
    workRoot: o.workRoot,
    concurrency: () => settings.get('jobs.concurrency'),
    emit: (event) => {
      o.emit(event)
      if (event.status === 'awaiting-confirmation')
        void batchesRef
          ?.settleTotal(event.id)
          .catch((err: unknown) => o.log.jobs.error('batch total', err))
    },
    ...(o.logExcerpt ? { logExcerpt: o.logExcerpt } : {}),
    log: o.log.jobs
  })
  jobsRef = jobs
  const batches = new BatchService({
    batches: batchRepo,
    jobs,
    mkv,
    presets: presetSource,
    ...(media ? { media } : {}),
    preferredSourceLangs: () => settings.get('tracks.preferredSourceLangs'),
    autoConfirmBelowUsd: () => settings.get('preflight.autoConfirmBelowUsd')
  })
  batchesRef = batches
  const preferences = new PreferencesService({
    settings,
    presetExists: (id) =>
      presets.get(id).then(
        () => true,
        () => false
      ),
    // Raising concurrency wakes the queue immediately; lowering it takes effect as running jobs finish.
    onChanged: (keys) => {
      if (keys.includes('jobs.concurrency')) jobs.kick()
      if (keys.includes('llm.rateLimit.freeTier')) freeQuota.invalidate()
      o.onSettingsChanged?.(keys)
    }
  })
  const validateApiKey = (key: string): Promise<KeyInfo> =>
    validateOpenRouterKey((signal, k) => client.keyInfo(signal, k), key)
  return {
    jobs,
    startPreview,
    presets,
    mkv,
    models,
    settings,
    preferences,
    batches,
    freeQuota,
    validateApiKey
  }
}
