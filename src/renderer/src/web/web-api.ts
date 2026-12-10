import { createApiSurface, type Invoke } from '@shared/api-surface'
import {
  EVENT_CHANNELS,
  INVOKE_CHANNELS,
  type BakaSubApi,
  type EventChannel,
  type IpcResult
} from '@shared/ipc-contract'
import {
  EVENTS_PATH,
  INVOKE_PATH,
  LOGS_EXPORT_PATH,
  PRESETS_EXPORT_PATH,
  SELECTION_FIELD,
  webArtworkUrl
} from '@shared/web-api'
import type { PickRequest, PickResult } from './pick-bridge'
import type { StreamStatus } from './stream-status'

export interface WebApiDeps {
  fetch: typeof fetch
  /** Opens the one SSE stream, lazily, on the first `events.on`. */
  eventSource: (url: string) => EventSource
  /** The volume browser (`pickBridge.request`). */
  pick: (request: PickRequest) => Promise<PickResult>
  /** `window.open` with no opener. */
  openWindow: (url: string) => void
  /** Triggers a browser file download without writing anything on the server. */
  download: (filename: string, data: BlobPart, type: string) => void
  /** Called when the server answers 401 so the UI returns to the login gate. */
  onUnauthorized?: () => void
  /** Optional subscription to close the SSE stream when signed out. */
  onSignOut?: (close: () => void) => void
  /** The stream opened, dropped or was closed (`stream-status.ts`). */
  onStreamStatus?: (status: StreamStatus) => void
  /** The stream came back after a drop: events sent meanwhile were lost, refetch. */
  onResync?: () => void
  /** Timer for reopening a stream the browser gave up on; injectable for tests. */
  setTimeout?: (fn: () => void, ms: number) => unknown
  clearTimeout?: (handle: unknown) => void
}

/** Delay before reopening a stream the browser closed (HTTP error, proxy page): 1 s … 30 s. */
export const reopenDelay = (attempt: number): number => Math.min(30_000, 1_000 * 2 ** attempt)

/** `EventSource.CLOSED`, without relying on the global in tests. */
const CLOSED = 2

const unreachable = (message: string): IpcResult<never> => ({
  ok: false,
  error: { code: 'SERVER_UNREACHABLE', message }
})

/** Reads the filename from `Content-Disposition` (RFC 5987 `filename*` first, then `filename`). */
export function filenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback
  const star = /filename\*\s*=\s*(?:UTF-8|utf-8)''([^;]+)/i.exec(header)
  if (star) {
    try {
      const decoded = decodeURIComponent(star[1].trim())
      if (decoded) return decoded
    } catch {
      // Fall through to plain filename.
    }
  }
  const plain = /filename\s*=\s*"([^"]+)"|filename\s*=\s*([^;\s]+)/i.exec(header)
  const name = (plain?.[1] ?? plain?.[2])?.trim()
  return name || fallback
}

async function parseJsonResponse<T>(
  res: Response,
  onUnauthorized?: () => void
): Promise<IpcResult<T>> {
  try {
    const body = rewriteArtwork((await res.json()) as IpcResult<T>)
    if (res.status === 401) onUnauthorized?.()
    return body
  } catch {
    if (res.status === 401) {
      onUnauthorized?.()
      return { ok: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
    }
    // A proxy error page or a server that went away mid-response.
    return unreachable(`HTTP ${res.status}`)
  }
}

/** Posts JSON to a server endpoint and returns the standard `IpcResult` envelope. */
export async function postJson<T>(
  fetchFn: typeof fetch,
  url: string,
  body: unknown,
  onUnauthorized?: () => void
): Promise<IpcResult<T>> {
  let res: Response
  try {
    res = await fetchFn(url, {
      method: 'POST',
      headers: body === undefined ? undefined : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    })
  } catch (err) {
    return unreachable(err instanceof Error ? err.message : 'fetch failed')
  }
  return parseJsonResponse<T>(res, onUnauthorized)
}

/**
 * `bakasub-media://` URLs in results and events (TMDB artwork of `Job.media`, lookups) become
 * the server's `/artwork/` route; the rest of the payload is returned as is.
 */
export function rewriteArtwork<T>(value: T): T {
  if (typeof value === 'string') return webArtworkUrl(value) as T
  if (Array.isArray(value)) return value.map(rewriteArtwork) as T
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(value)) out[k] = rewriteArtwork(v)
    return out as T
  }
  return value
}

/** Only web pages leave the app; the desktop's allowlist lives in the server's opener. */
function isWebUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || u.protocol === 'http:'
  } catch {
    return false
  }
}

/**
 * `window.api` for the browser UI of the server version: the same contract as the Electron
 * preload (`createApiSurface`), over `POST /api/invoke/:channel` and one `EventSource` on
 * `/api/events`. What the desktop does through the OS becomes:
 *
 * - dialogs: the volume browser, whose selection goes to the server in the same call;
 * - `app.openExternal`: a new browser tab;
 * - `files.pathFor`: nothing (a browser never sees server paths), so drops are refused in the UI.
 */
export function createWebApi(deps: WebApiDeps): BakaSubApi {
  const invokeAllowlist: ReadonlySet<string> = new Set(INVOKE_CHANNELS)
  const eventAllowlist: ReadonlySet<string> = new Set(EVENT_CHANNELS)

  const handleUnauthorized = (): void => {
    closeStream()
    deps.onUnauthorized?.()
  }

  const post = async (channel: string, body: unknown): Promise<IpcResult<never>> => {
    if (!invokeAllowlist.has(channel)) throw new Error(`IPC channel not allowed: ${channel}`)
    return postJson<never>(deps.fetch, INVOKE_PATH + channel, body, handleUnauthorized)
  }
  const invoke = ((channel: string, ...args: unknown[]) => post(channel, args[0])) as Invoke

  const downloadFrom = async (
    url: string,
    init: RequestInit,
    fallbackName: string,
    mimeType: string
  ): Promise<IpcResult<{ filename: string; headers: Headers }>> => {
    let res: Response
    try {
      res = await deps.fetch(url, init)
    } catch (err) {
      return unreachable(err instanceof Error ? err.message : 'fetch failed')
    }
    if (!res.ok) return parseJsonResponse<never>(res, handleUnauthorized)
    const text = await res.text()
    const filename = filenameFromDisposition(res.headers.get('content-disposition'), fallbackName)
    deps.download(filename, text, res.headers.get('content-type') ?? mimeType)
    return { ok: true, data: { filename, headers: res.headers } }
  }

  // One stream for every channel; the server forwards the bus as `event: <channel>`.
  // Sign-out and 401 close the stream but keep `listeners`: the next `on()` reopens it
  // and re-attaches every channel that still has subscribers.
  //
  // Reconnection: on a network drop or a server restart the browser retries by itself
  // (`readyState` CONNECTING); when it gives up (`CLOSED`, e.g. a 502 from a proxy while the
  // server restarts) the stream is reopened here with a backoff. Either way the next `open`
  // after a first one triggers `onResync`, since the events sent meanwhile are lost.
  const schedule = deps.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms))
  const cancel =
    deps.clearTimeout ??
    ((h) => globalThis.clearTimeout(h as ReturnType<typeof globalThis.setTimeout>))
  let source: EventSource | null = null
  let reopenTimer: unknown = null
  let reopenAttempt = 0
  let everOpened = false
  const attached = new Set<EventChannel>()
  const listeners = new Map<EventChannel, Set<(payload: unknown) => void>>()

  const dropSource = (): void => {
    source?.close?.()
    source = null
    attached.clear()
  }
  const closeStream = (): void => {
    if (reopenTimer !== null) cancel(reopenTimer)
    reopenTimer = null
    reopenAttempt = 0
    dropSource()
    deps.onStreamStatus?.('idle')
  }
  deps.onSignOut?.(closeStream)

  const listen = (channel: EventChannel): void => {
    if (!source || attached.has(channel)) return
    attached.add(channel)
    source.addEventListener(channel, (e) => {
      let payload: unknown
      try {
        payload = rewriteArtwork(JSON.parse((e as MessageEvent<string>).data))
      } catch {
        return
      }
      for (const l of listeners.get(channel) ?? []) l(payload)
    })
  }

  const openStream = (): void => {
    const s = deps.eventSource(EVENTS_PATH)
    source = s
    s.addEventListener('open', () => {
      if (source !== s) return
      reopenAttempt = 0
      deps.onStreamStatus?.('connected')
      if (everOpened) deps.onResync?.()
      everOpened = true
    })
    s.addEventListener('error', () => {
      if (source !== s) return
      deps.onStreamStatus?.('reconnecting')
      if (s.readyState !== CLOSED) return
      dropSource()
      reopenTimer = schedule(() => {
        reopenTimer = null
        if (!source && hasSubscribers()) openStream()
      }, reopenDelay(reopenAttempt++))
    })
    for (const [channel, set] of listeners) if (set.size > 0) listen(channel)
  }
  const hasSubscribers = (): boolean => [...listeners.values()].some((set) => set.size > 0)

  const attach = (channel: EventChannel): void => {
    // A reopen is pending after a drop: it attaches every subscribed channel when it fires.
    if (!source && reopenTimer === null) openStream()
    listen(channel)
  }

  const api = createApiSurface(invoke, {
    files: { pathFor: () => '' },
    events: {
      on(channel, listener) {
        if (!eventAllowlist.has(channel)) throw new Error(`IPC event not allowed: ${channel}`)
        let set = listeners.get(channel)
        if (!set) {
          set = new Set()
          listeners.set(channel, set)
        }
        const l = listener as (payload: unknown) => void
        set.add(l)
        attach(channel)
        return () => void set.delete(l)
      }
    }
  })

  const select = (
    request: Record<string, unknown>,
    selection: PickResult
  ): Record<string, unknown> => ({
    ...request,
    [SELECTION_FIELD]: selection
  })

  return {
    ...api,
    app: {
      ...api.app,
      openExternal: async (url): Promise<IpcResult<{ opened: true }>> => {
        if (!isWebUrl(url)) return { ok: false, error: { code: 'URL_NOT_ALLOWED', message: url } }
        deps.openWindow(url)
        return { ok: true, data: { opened: true } }
      }
    },
    logs: {
      ...api.logs,
      export: async (query) => {
        const res = await downloadFrom(
          query?.jobId
            ? `${LOGS_EXPORT_PATH}?jobId=${encodeURIComponent(query.jobId)}`
            : LOGS_EXPORT_PATH,
          { method: 'GET' },
          'bakasub-logs.log',
          'text/plain; charset=utf-8'
        )
        if (!res.ok) return res
        return { ok: true, data: { path: res.data.filename } }
      }
    },
    presets: {
      ...api.presets,
      export: async (ids) => {
        const res = await downloadFrom(
          PRESETS_EXPORT_PATH,
          {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ ids })
          },
          'bakasub-presets.json',
          'application/json; charset=utf-8'
        )
        if (!res.ok) return res
        const rawCount = Number(res.data.headers.get('x-preset-count'))
        const count = Number.isFinite(rawCount) && rawCount > 0 ? rawCount : ids.length
        return { ok: true, data: { path: res.data.filename, count } }
      }
    },
    dialog: {
      openFiles: async (kind, multiple) => {
        const picked = await deps.pick({ mode: 'files', kind, multiple: multiple ?? false })
        if (!Array.isArray(picked) || !picked.length) return { ok: true, data: { paths: [] } }
        return post('dialog:open-files', select({ kind, multiple }, picked))
      },
      openFolder: async () => {
        const picked = await deps.pick({ mode: 'folder' })
        if (typeof picked !== 'string') return { ok: true, data: { path: null } }
        return post('dialog:open-folder', select({}, picked))
      }
    }
  }
}
