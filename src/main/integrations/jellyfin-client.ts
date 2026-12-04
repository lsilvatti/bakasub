import { z } from 'zod'
import type {
  IntegrationConfig,
  JellyfinLibraryFolder,
  JellyfinServerInfo,
  JellyfinTestRequest
} from '../../shared/ipc-contract'
import type { AppErrorCode } from '../errors'
import { logger, type ScopedLogger } from '../logging/logger'
import {
  DEFAULT_INTEGRATION_TIMEOUT_MS,
  executeIntegrationRequest,
  type IntegrationHttpErrorCode
} from './integration-http'

export const JELLYFIN_TIMEOUT_MS = DEFAULT_INTEGRATION_TIMEOUT_MS

export type JellyfinErrorCode = IntegrationHttpErrorCode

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

  private request(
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
    return executeIntegrationRequest(
      {
        serviceName: 'Jellyfin',
        config: opts.config,
        getApiKey: this.o.getApiKey,
        urlOverride: opts.urlOverride,
        apiKeyOverride: opts.apiKeyOverride,
        authHeaders: (apiKey) => ({ Authorization: `MediaBrowser Token="${apiKey}"` }),
        isValidApiKey: (apiKey) => !/["\r\n]/.test(apiKey),
        fetch: this.fetch,
        log: this.log,
        timeoutMs: this.timeoutMs,
        createError: (code, message, errOpts) => new JellyfinError(code, message, errOpts)
      },
      {
        method,
        path,
        body: opts.body,
        expectJson: opts.expectJson,
        signal: opts.signal
      }
    )
  }
}
