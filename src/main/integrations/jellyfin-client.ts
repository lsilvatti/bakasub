import { z } from 'zod'
import type {
  IntegrationConfig,
  JellyfinLibraryFolder,
  JellyfinServerInfo,
  JellyfinTestRequest
} from '../../shared/ipc-contract'
import type { AppErrorCode } from '../errors'
import { logger, redactor, type ScopedLogger } from '../logging/logger'

export const JELLYFIN_TIMEOUT_MS = 10_000

export type JellyfinErrorCode =
  'UNREACHABLE' | 'UNAUTHORIZED' | 'TIMEOUT' | 'DISABLED' | 'UNCONFIGURED' | `HTTP_${number}`

/** Maps a `JellyfinError` code onto the stable `AppErrorCode` used across IPC and UI error translations. */
export function jellyfinAppErrorCode(err: JellyfinError): AppErrorCode {
  switch (err.code) {
    case 'DISABLED':
      return 'JELLYFIN_DISABLED'
    case 'UNCONFIGURED':
      return 'JELLYFIN_UNCONFIGURED'
    case 'UNAUTHORIZED':
      return 'JELLYFIN_AUTH'
    case 'UNREACHABLE':
      return 'JELLYFIN_UNREACHABLE'
    case 'TIMEOUT':
      return 'JELLYFIN_TIMEOUT'
    default:
      return 'JELLYFIN_HTTP'
  }
}

export class JellyfinError extends Error {
  readonly status?: number

  constructor(
    readonly code: JellyfinErrorCode,
    message: string,
    options?: { status?: number }
  ) {
    super(message)
    this.name = 'JellyfinError'
    this.status = options?.status
  }
}

export interface JellyfinClientOptions {
  getConfig: () => Promise<IntegrationConfig>
  getApiKey: () => Promise<string | null>
  fetch?: typeof fetch
  log?: Pick<ScopedLogger, 'error'>
  timeoutMs?: number
}

const systemInfoSchema = z.looseObject({
  ServerName: z.string().optional(),
  serverName: z.string().optional(),
  Version: z.string().optional(),
  version: z.string().optional()
})

const virtualFoldersSchema = z.array(
  z.looseObject({
    Name: z.string().optional(),
    name: z.string().optional(),
    Locations: z.array(z.string()).nullish(),
    locations: z.array(z.string()).nullish()
  })
)

function sanitizeMessage(text: string, apiKey?: string | null): string {
  const redacted = redactor.text(text)
  if (!apiKey) return redacted
  return redacted.split(apiKey).join('***')
}

function buildEndpointUrl(baseUrl: string, path: string): URL {
  const normalized = baseUrl.trim().replace(/\/+$/, '')
  let parsed: URL
  try {
    parsed = new URL(`${normalized}${path}`)
  } catch {
    throw new JellyfinError('UNCONFIGURED', 'Jellyfin URL is invalid')
  }
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.username !== '' ||
    parsed.password !== ''
  ) {
    throw new JellyfinError('UNCONFIGURED', 'Jellyfin URL is not allowed')
  }
  return parsed
}

/**
 * Shared HTTP client for Jellyfin (used by both Electron Main and the headless server).
 * All requests authenticate with `Authorization: MediaBrowser Token="<key>"` read from
 * `SecretVault` and time out after 10 s.
 */
export class JellyfinClient {
  private readonly fetch: typeof fetch
  private readonly log: Pick<ScopedLogger, 'error'>
  private readonly timeoutMs: number

  constructor(private readonly o: JellyfinClientOptions) {
    this.fetch = o.fetch ?? globalThis.fetch
    this.log = o.log ?? logger.http
    this.timeoutMs = o.timeoutMs ?? JELLYFIN_TIMEOUT_MS
  }

  /**
   * `GET /System/Info` -> `{ serverName, version }`.
   * Accepts optional draft `url` / `apiKey` overrides so the UI can verify unsaved changes before persisting.
   */
  async testConnection(
    overrides?: JellyfinTestRequest,
    signal?: AbortSignal
  ): Promise<JellyfinServerInfo> {
    const config = await this.requireEnabledConfig()
    const body = await this.request('GET', '/System/Info', {
      config,
      urlOverride: overrides?.url,
      apiKeyOverride: overrides?.apiKey,
      expectJson: true,
      signal
    })
    const parsed = systemInfoSchema.safeParse(body)
    const serverName = parsed.success
      ? (parsed.data.ServerName ?? parsed.data.serverName ?? '')
      : ''
    const version = parsed.success ? (parsed.data.Version ?? parsed.data.version ?? '') : ''
    if (!parsed.success || !version.trim()) {
      const msg = 'Jellyfin returned an unexpected /System/Info response'
      this.log.error(msg)
      throw new JellyfinError('UNREACHABLE', msg)
    }
    return { serverName, version }
  }

  /** `GET /Library/VirtualFolders` -> `{ name, locations[] }[]`. */
  async listLibraryFolders(signal?: AbortSignal): Promise<JellyfinLibraryFolder[]> {
    const config = await this.requireEnabledConfig()
    const body = await this.request('GET', '/Library/VirtualFolders', {
      config,
      expectJson: true,
      signal
    })
    const parsed = virtualFoldersSchema.safeParse(body)
    if (!parsed.success) {
      const msg = 'Jellyfin returned an unexpected /Library/VirtualFolders response'
      this.log.error(msg)
      throw new JellyfinError('UNREACHABLE', msg)
    }
    return parsed.data.map((folder) => ({
      name: folder.Name ?? folder.name ?? '',
      locations: folder.Locations ?? folder.locations ?? []
    }))
  }

  /**
   * `POST /Library/Media/Updated` with `{ Updates: [{ Path, UpdateType: "Modified" }] }`.
   * Paths must already be mapped to Jellyfin's filesystem. No-op when disabled or empty.
   */
  async notifyPathsUpdated(paths: readonly string[], signal?: AbortSignal): Promise<void> {
    const config = await this.o.getConfig()
    if (!config.enabled) return
    const unique = [...new Set(paths.filter((p) => p.length > 0))]
    if (unique.length === 0) return

    await this.request('POST', '/Library/Media/Updated', {
      config,
      body: {
        Updates: unique.map((path) => ({ Path: path, UpdateType: 'Modified' }))
      },
      expectJson: false,
      signal
    })
  }

  /** `POST /Library/Refresh` to trigger a full library scan. */
  async refreshAllLibraries(signal?: AbortSignal): Promise<void> {
    const config = await this.requireEnabledConfig()
    await this.request('POST', '/Library/Refresh', { config, expectJson: false, signal })
  }

  private async requireEnabledConfig(): Promise<IntegrationConfig> {
    const config = await this.o.getConfig()
    if (!config.enabled) {
      throw new JellyfinError('DISABLED', 'Jellyfin integration is disabled')
    }
    return config
  }

  private async request(
    method: 'GET' | 'POST',
    path: string,
    opts: {
      config: IntegrationConfig
      urlOverride?: string
      apiKeyOverride?: string
      body?: unknown
      expectJson: boolean
      signal?: AbortSignal
    }
  ): Promise<unknown> {
    const rawUrl = (opts.urlOverride ?? opts.config.url).trim()
    const apiKey =
      opts.apiKeyOverride !== undefined ? opts.apiKeyOverride : await this.o.getApiKey()
    if (!rawUrl || !apiKey) {
      throw new JellyfinError('UNCONFIGURED', 'Jellyfin URL or API key is not configured')
    }
    if (/["\r\n]/.test(apiKey)) {
      throw new JellyfinError('UNAUTHORIZED', 'Jellyfin API key contains invalid characters')
    }

    const endpointUrl = buildEndpointUrl(rawUrl, path)
    const headers: Record<string, string> = {
      Accept: 'application/json',
      Authorization: `MediaBrowser Token="${apiKey}"`
    }
    if (opts.body !== undefined) {
      headers['Content-Type'] = 'application/json'
    }

    const timeout = AbortSignal.timeout(this.timeoutMs)
    const combinedSignal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout

    let res: Response
    try {
      res = await this.fetch(endpointUrl, {
        method,
        headers,
        ...(opts.body !== undefined ? { body: JSON.stringify(opts.body) } : {}),
        signal: combinedSignal
      })
    } catch (err) {
      if (timeout.aborted || (err instanceof Error && err.name === 'TimeoutError')) {
        const msg = `Jellyfin request timed out (${this.timeoutMs} ms): ${method} ${path}`
        this.log.error(msg)
        throw new JellyfinError('TIMEOUT', msg)
      }
      const rawReason = err instanceof Error ? err.message : 'network error'
      const safeReason = sanitizeMessage(rawReason, apiKey)
      const msg = opts.signal?.aborted
        ? `Jellyfin request cancelled: ${method} ${path}`
        : `Jellyfin unreachable on ${method} ${path}`
      this.log.error(`${msg}: ${safeReason}`)
      throw new JellyfinError('UNREACHABLE', msg)
    }

    if (res.status === 401 || res.status === 403) {
      await res.body?.cancel().catch(() => undefined)
      const msg = `Jellyfin rejected API key (${res.status}) on ${method} ${path}`
      this.log.error(msg)
      throw new JellyfinError('UNAUTHORIZED', msg, { status: res.status })
    }

    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined)
      const code = `HTTP_${res.status}` as const
      const msg = `Jellyfin ${code} on ${method} ${path}`
      this.log.error(msg)
      throw new JellyfinError(code, msg, { status: res.status })
    }

    if (!opts.expectJson) {
      await res.body?.cancel().catch(() => undefined)
      return undefined
    }

    try {
      return (await res.json()) as unknown
    } catch {
      const msg = `Jellyfin returned invalid JSON on ${method} ${path}`
      this.log.error(msg)
      throw new JellyfinError('UNREACHABLE', msg)
    }
  }
}
