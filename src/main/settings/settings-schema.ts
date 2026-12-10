import { z } from 'zod'
import {
  DEFAULT_INTEGRATION_CONFIG,
  integrationConfigSchema
} from '../integrations/integration-schema'
import { cleanupSchema } from '../jobs/cleanup-schema'

/**
 * Single registry of non-secret settings: key -> Zod schema + default value.
 * Missing or invalid values fall back to the default. Secrets belong in `SecretVault`.
 */
export const SETTINGS_SCHEMA = {
  /** TTL-cached `/api/v1/models` catalog (see `src/main/llm/model-catalog.ts`). */
  'models.cache': {
    schema: z
      .object({
        /** `MODELS_CACHE_VERSION`; omitted in legacy v1 cache entries. */
        version: z.number().int().optional(),
        fetchedAt: z.number(),
        /** Pre-normalized entries; `ModelCatalog` revalidates each item on read. */
        models: z.array(z.unknown())
      })
      .nullable(),
    default: null
  },
  /** Fallback OpenRouter model when the active preset does not specify one. */
  'translation.defaultModel': { schema: z.string().min(1).max(200).nullable(), default: null },
  /** No factory default; onboarding requires a choice. Always a member of `targetLangs`. */
  'translation.defaultTargetLang': {
    schema: z.string().min(1).max(35).nullable(),
    default: null as string | null
  },
  /** Enabled target languages as canonical BCP-47 tags. */
  'translation.targetLangs': {
    schema: z.array(z.string().min(1).max(35)).max(30),
    default: [] as string[]
  },
  /** Favorited OpenRouter model IDs offered during translation; always includes the default. */
  'models.favorites': {
    schema: z.array(z.string().min(1).max(200)).max(50),
    default: [] as string[]
  },
  'translation.defaultPresetId': { schema: z.string().min(1).max(64), default: 'builtin:series' },
  /** UI and guide language; `null` follows the OS locale. */
  'ui.language': {
    schema: z.enum(['en', 'pt-BR']).nullable(),
    default: null as 'en' | 'pt-BR' | null
  },
  /** Last selected video output mode (`mux` = MKV, `subtitle` = subtitle file only). */
  'output.mode': {
    schema: z.enum(['mux', 'subtitle', 'both']),
    default: 'mux' as 'mux' | 'subtitle' | 'both'
  },
  /** Last selected naming convention for extracted subtitles (`player` = `<base>.<lang>.<ext>`). */
  'output.extractNaming': {
    schema: z.enum(['player', 'track']),
    default: 'player' as 'player' | 'track'
  },
  /** Last selected cleanup options; `keepLyrics` only applies when `hearingImpaired` is enabled. */
  'translation.cleanup': {
    schema: cleanupSchema,
    default: { hearingImpaired: false, keepLyrics: true, removeTags: false, removeEmoji: false }
  },
  /** `debug` enables verbose logging immediately without restart. */
  'logs.level': { schema: z.enum(['info', 'debug']), default: 'info' as 'info' | 'debug' },
  /** Silent update check after boot; never downloads or installs automatically. */
  'updates.autoCheck': { schema: z.boolean(), default: true },
  /** Native notifications (see `src/main/notifications`). Category flags require `notifications.enabled`. */
  'notifications.enabled': { schema: z.boolean(), default: true },
  'notifications.job': { schema: z.boolean(), default: true },
  'notifications.batch': { schema: z.boolean(), default: true },
  'notifications.update': { schema: z.boolean(), default: true },
  /** Whether the post-first-translation prompt to add a TMDB key was dismissed. */
  'tmdb.inviteDismissed': { schema: z.boolean(), default: false },
  /** Renderer-only: use artwork from a queued item as backdrop on screens without their own art. */
  'ui.historyBackdrop': { schema: z.boolean(), default: true },
  'jobs.concurrency': { schema: z.number().int().min(1).max(4), default: 2 },
  /**
   * Auto-confirm preflight when estimated max cost (USD) is below this threshold.
   * `0` (default) only auto-confirms zero-cost jobs. There is no "always ask" sentinel:
   * `null` would delete the row (see `SettingsRepository.set`) and revert to default,
   * and `0` already prompts for any non-zero cost.
   */
  'preflight.autoConfirmBelowUsd': { schema: z.number().min(0).max(1000), default: 0 },
  /**
   * OpenRouter rate limits and retry settings (see `docs/rate-limits.md`).
   * Read per request so changes apply to in-flight jobs. `freeRpm` 20 matches OpenRouter's limit.
   */
  'llm.rateLimit.freeRpm': { schema: z.number().int().min(1).max(60), default: 20 },
  /** `null` = uncapped (OpenRouter imposes no limit on paid models; upstream providers may still return 429). */
  'llm.rateLimit.paidRpm': {
    schema: z.number().int().min(1).max(1000).nullable(),
    default: null as number | null
  },
  /** Free daily quota tier: `auto` reads `GET /key`; `under-10` = 50/day, `over-10` = 1000/day. */
  'llm.rateLimit.freeTier': {
    schema: z.enum(['auto', 'under-10', 'over-10']),
    default: 'auto' as 'auto' | 'under-10' | 'over-10'
  },
  'llm.retry.maxThrottled': { schema: z.number().int().min(1).max(10), default: 5 },
  'llm.retry.maxTransient': { schema: z.number().int().min(1).max(10), default: 3 },
  'llm.retry.baseDelayMs': { schema: z.number().int().min(250).max(10_000), default: 1000 },
  'llm.retry.maxDelayMs': { schema: z.number().int().min(1000).max(120_000), default: 30_000 },
  /** Extra chunk-level retry rounds (60s, 120s, ...) after transport retries are exhausted. */
  'llm.retry.chunkRounds': { schema: z.number().int().min(0).max(5), default: 2 },
  /**
   * Translation parallelism (see `docs/llm.md`, "Lanes"). `perJob` caps lanes per file
   * (1 = sequential); `*MaxInFlight` caps global in-flight requests per tier across all jobs
   * (AIMD operates below this ceiling). Recommended ranges live in `CONCURRENCY_RECOMMENDED`.
   */
  'llm.concurrency.perJob': { schema: z.number().int().min(1).max(8), default: 4 },
  'llm.concurrency.paidMaxInFlight': { schema: z.number().int().min(1).max(32), default: 8 },
  'llm.concurrency.freeMaxInFlight': { schema: z.number().int().min(1).max(10), default: 3 },
  /** Ordered preferred source languages for automatic batch track selection. */
  'tracks.preferredSourceLangs': {
    schema: z.array(z.string().min(1).max(35)).max(10),
    default: ['en']
  },
  /** External integration settings (API keys are stored in `SecretVault`). */
  'integrations.jellyfin': {
    schema: integrationConfigSchema,
    default: DEFAULT_INTEGRATION_CONFIG
  },
  'integrations.bazarr': {
    schema: integrationConfigSchema,
    default: DEFAULT_INTEGRATION_CONFIG
  },
  'integrations.sonarr': {
    schema: integrationConfigSchema,
    default: DEFAULT_INTEGRATION_CONFIG
  },
  'integrations.radarr': {
    schema: integrationConfigSchema,
    default: DEFAULT_INTEGRATION_CONFIG
  }
} as const satisfies Record<string, { schema: z.ZodType; default: unknown }>

export type SettingKey = keyof typeof SETTINGS_SCHEMA
export type SettingValue<K extends SettingKey> = z.infer<(typeof SETTINGS_SCHEMA)[K]['schema']>
