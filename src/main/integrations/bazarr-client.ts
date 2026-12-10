import { z } from 'zod'
import type {
  BazarrEmbeddedSubsSetting,
  BazarrTestRequest,
  IntegrationConfig
} from '../../shared/ipc-contract'
import { AppError, type AppErrorCode } from '../errors'
import { logger, type ScopedLogger } from '../logging/logger'
import {
  parseLanguageEquivalences,
  profileLanguages,
  type BazarrLanguageEquivalence,
  type BazarrLanguageProfile
} from './bazarr-languages'
import {
  DEFAULT_INTEGRATION_TIMEOUT_MS,
  executeIntegrationRequest,
  type IntegrationHttpErrorCode
} from './integration-http'

export const BAZARR_TIMEOUT_MS = DEFAULT_INTEGRATION_TIMEOUT_MS
const BAZARR_SCAN_ACTION = 'scan-disk' as const

export type BazarrErrorCode = IntegrationHttpErrorCode

/** Maps a `BazarrError` code onto the stable `AppErrorCode` used across IPC and UI error translations. */
export function bazarrAppErrorCode(err: BazarrError): AppErrorCode {
  switch (err.code) {
    case 'DISABLED':
      return 'BAZARR_DISABLED'
    case 'UNCONFIGURED':
      return 'BAZARR_UNCONFIGURED'
    case 'UNAUTHORIZED':
      return 'BAZARR_AUTH'
    case 'UNREACHABLE':
      return 'BAZARR_UNREACHABLE'
    case 'TIMEOUT':
      return 'BAZARR_TIMEOUT'
    default:
      return 'BAZARR_HTTP'
  }
}

export class BazarrError extends Error {
  readonly status?: number

  constructor(
    readonly code: BazarrErrorCode,
    message: string,
    options?: { status?: number }
  ) {
    super(message)
    this.name = 'BazarrError'
    this.status = options?.status
  }
}

export interface BazarrSeries {
  sonarrSeriesId: number
  path: string
  /** Bazarr language profile; `null` = the item has none (Bazarr wants no subtitle for it). */
  profileId: number | null
}

export interface BazarrMovie {
  radarrId: number
  path: string
  profileId: number | null
}

export interface BazarrClientOptions {
  getConfig: () => Promise<IntegrationConfig>
  getApiKey: () => Promise<string | null>
  fetch?: typeof fetch
  log?: Pick<ScopedLogger, 'error'>
  timeoutMs?: number
}

const systemStatusSchema = z.looseObject({
  data: z.looseObject({
    bazarr_version: z.string()
  })
})

const seriesListSchema = z.looseObject({
  data: z.array(
    z.looseObject({
      sonarrSeriesId: z.number().int(),
      path: z.string().nullish(),
      profileId: z.number().int().nullish()
    })
  )
})

const moviesListSchema = z.looseObject({
  data: z.array(
    z.looseObject({
      radarrId: z.number().int(),
      path: z.string().nullish(),
      profileId: z.number().int().nullish()
    })
  )
})

// `GET /api/system/languages/profiles` answers a bare array (no `data` wrapper); accept both.
const languageProfilesSchema = z.union([
  z.array(z.unknown()),
  z.looseObject({ data: z.array(z.unknown()) })
])

const languageProfileSchema = z.looseObject({
  profileId: z.number().int(),
  name: z.string().nullish(),
  items: z.array(z.looseObject({ language: z.string(), forced: z.unknown().optional() })).nullish()
})

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseEmbeddedSubsValue(raw: unknown): BazarrEmbeddedSubsSetting {
  if (typeof raw === 'boolean') return raw ? 'enabled' : 'disabled'
  if (typeof raw === 'string') {
    const normalized = raw.trim().toLowerCase()
    if (normalized === 'true') return 'enabled'
    if (normalized === 'false') return 'disabled'
  }
  return 'unknown'
}

function extractEmbeddedSubsSetting(body: unknown): BazarrEmbeddedSubsSetting {
  if (!isRecord(body)) return 'unknown'
  const root = isRecord(body.data) ? body.data : body
  const general = root.general
  if (!isRecord(general) || !('use_embedded_subs' in general)) return 'unknown'
  return parseEmbeddedSubsValue(general.use_embedded_subs)
}

/**
 * Shared HTTP client for Bazarr (used by both Electron Main and the headless server).
 * Authenticates via `X-API-KEY` read from `SecretVault` and times out after 10 s.
 * Only triggers `scan-disk` actions on affected items.
 */
export class BazarrClient {
  private readonly fetch: typeof fetch
  private readonly log: Pick<ScopedLogger, 'error'>
  private readonly timeoutMs: number

  constructor(private readonly o: BazarrClientOptions) {
    this.fetch = o.fetch ?? globalThis.fetch
    this.log = o.log ?? logger.http
    this.timeoutMs = o.timeoutMs ?? BAZARR_TIMEOUT_MS
  }

  /**
   * `GET /api/system/status` -> `{ version }`.
   * Accepts optional draft `url` / `apiKey` overrides so the UI can verify unsaved changes before persisting.
   */
  async testConnection(
    overrides?: BazarrTestRequest,
    signal?: AbortSignal
  ): Promise<{ version: string }> {
    const config = await this.requireEnabledConfig()
    const body = await this.request('GET', '/api/system/status', {
      config,
      urlOverride: overrides?.url,
      apiKeyOverride: overrides?.apiKey,
      expectJson: true,
      signal
    })
    const parsed = systemStatusSchema.safeParse(body)
    const version = parsed.success ? parsed.data.data.bazarr_version.trim() : ''
    if (!parsed.success || !version) {
      const msg = 'Bazarr returned an unexpected /api/system/status response'
      this.log.error(msg)
      throw new BazarrError('UNREACHABLE', msg)
    }
    return { version }
  }

  /**
   * `GET /api/system/settings` -> checks `general.use_embedded_subs`.
   * Missing or unrecognized keys return `'unknown'` without throwing.
   */
  async readEmbeddedSubsSetting(
    overrides?: BazarrTestRequest,
    signal?: AbortSignal
  ): Promise<BazarrEmbeddedSubsSetting> {
    const config = await this.requireEnabledConfig()
    const body = await this.request('GET', '/api/system/settings', {
      config,
      urlOverride: overrides?.url,
      apiKeyOverride: overrides?.apiKey,
      expectJson: true,
      signal
    })
    return extractEmbeddedSubsSetting(body)
  }

  /**
   * `GET /api/system/settings` -> `general.language_equals` (Settings -> Languages -> Mappings),
   * normalized to one-way BCP-47 pairs. Bazarr before 1.2.2 does not expose the key: returns `[]`.
   */
  async readLanguageEquivalences(signal?: AbortSignal): Promise<BazarrLanguageEquivalence[]> {
    const config = await this.requireEnabledConfig()
    const body = await this.request('GET', '/api/system/settings', {
      config,
      expectJson: true,
      signal
    })
    const root = isRecord(body) && isRecord(body.data) ? body.data : body
    const general = isRecord(root) ? root.general : undefined
    const raw = isRecord(general) ? general.language_equals : undefined
    return Array.isArray(raw) ? parseLanguageEquivalences(raw) : []
  }

  /**
   * `GET /api/system/languages/profiles` -> profiles with their wanted languages (BCP-47,
   * forced-only entries excluded). Malformed profiles are skipped, not fatal.
   */
  async listLanguageProfiles(signal?: AbortSignal): Promise<BazarrLanguageProfile[]> {
    const config = await this.requireEnabledConfig()
    const body = await this.request('GET', '/api/system/languages/profiles', {
      config,
      expectJson: true,
      signal
    })
    const parsed = languageProfilesSchema.safeParse(body)
    if (!parsed.success) {
      const msg = 'Bazarr returned an unexpected /api/system/languages/profiles response'
      this.log.error(msg)
      throw new BazarrError('UNREACHABLE', msg)
    }
    const list = Array.isArray(parsed.data) ? parsed.data : parsed.data.data
    return list.flatMap((entry) => {
      const profile = languageProfileSchema.safeParse(entry)
      if (!profile.success) return []
      const { profileId, name, items } = profile.data
      return [{ id: profileId, name: name?.trim() ?? '', languages: profileLanguages(items ?? []) }]
    })
  }

  /** `GET /api/series` (default unpaginated `length=-1`) -> `{ sonarrSeriesId, path, profileId }[]`. */
  async listSeries(signal?: AbortSignal): Promise<BazarrSeries[]> {
    const config = await this.requireEnabledConfig()
    const body = await this.request('GET', '/api/series', {
      config,
      expectJson: true,
      signal
    })
    const parsed = seriesListSchema.safeParse(body)
    if (!parsed.success) {
      const msg = 'Bazarr returned an unexpected /api/series response'
      this.log.error(msg)
      throw new BazarrError('UNREACHABLE', msg)
    }
    return parsed.data.data.flatMap((item) => {
      const path = item.path?.trim() ?? ''
      if (item.sonarrSeriesId <= 0 || !path) return []
      return [{ sonarrSeriesId: item.sonarrSeriesId, path, profileId: item.profileId ?? null }]
    })
  }

  /** `GET /api/movies` (default unpaginated `length=-1`) -> `{ radarrId, path, profileId }[]`. */
  async listMovies(signal?: AbortSignal): Promise<BazarrMovie[]> {
    const config = await this.requireEnabledConfig()
    const body = await this.request('GET', '/api/movies', {
      config,
      expectJson: true,
      signal
    })
    const parsed = moviesListSchema.safeParse(body)
    if (!parsed.success) {
      const msg = 'Bazarr returned an unexpected /api/movies response'
      this.log.error(msg)
      throw new BazarrError('UNREACHABLE', msg)
    }
    return parsed.data.data.flatMap((item) => {
      const path = item.path?.trim() ?? ''
      if (item.radarrId <= 0 || !path) return []
      return [{ radarrId: item.radarrId, path, profileId: item.profileId ?? null }]
    })
  }

  /** `PATCH /api/series` with form fields `seriesid` and `action=scan-disk` (expects 204/2xx). */
  async scanSeries(seriesId: number, signal?: AbortSignal): Promise<void> {
    if (!Number.isInteger(seriesId) || seriesId <= 0) {
      throw new AppError('INVALID_INPUT', 'Invalid Bazarr series ID')
    }
    const config = await this.requireEnabledConfig()
    const form = new URLSearchParams({
      seriesid: String(seriesId),
      action: BAZARR_SCAN_ACTION
    })
    await this.request('PATCH', '/api/series', {
      config,
      form,
      expectJson: false,
      signal
    })
  }

  /** `PATCH /api/movies` with form fields `radarrid` and `action=scan-disk` (expects 204/2xx). */
  async scanMovie(radarrId: number, signal?: AbortSignal): Promise<void> {
    if (!Number.isInteger(radarrId) || radarrId <= 0) {
      throw new AppError('INVALID_INPUT', 'Invalid Bazarr movie ID')
    }
    const config = await this.requireEnabledConfig()
    const form = new URLSearchParams({
      radarrid: String(radarrId),
      action: BAZARR_SCAN_ACTION
    })
    await this.request('PATCH', '/api/movies', {
      config,
      form,
      expectJson: false,
      signal
    })
  }

  private async requireEnabledConfig(): Promise<IntegrationConfig> {
    const config = await this.o.getConfig()
    if (!config.enabled) {
      throw new BazarrError('DISABLED', 'Bazarr integration is disabled')
    }
    return config
  }

  private request(
    method: 'GET' | 'PATCH',
    path: string,
    opts: {
      config: IntegrationConfig
      urlOverride?: string
      apiKeyOverride?: string
      form?: URLSearchParams
      expectJson: boolean
      signal?: AbortSignal
    }
  ): Promise<unknown> {
    return executeIntegrationRequest(
      {
        serviceName: 'Bazarr',
        config: opts.config,
        getApiKey: this.o.getApiKey,
        urlOverride: opts.urlOverride,
        apiKeyOverride: opts.apiKeyOverride,
        authHeaders: (apiKey) => ({ 'X-API-KEY': apiKey }),
        fetch: this.fetch,
        log: this.log,
        timeoutMs: this.timeoutMs,
        createError: (code, message, errOpts) => new BazarrError(code, message, errOpts)
      },
      {
        method,
        path,
        form: opts.form,
        expectJson: opts.expectJson,
        signal: opts.signal
      }
    )
  }
}
