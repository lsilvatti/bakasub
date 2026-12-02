import { createApiSurface, type Invoke } from '@shared/api-surface'
import {
  EVENT_CHANNELS,
  INVOKE_CHANNELS,
  type BakaSubApi,
  type EventChannel,
  type IpcResult
} from '@shared/ipc-contract'
import { EVENTS_PATH, INVOKE_PATH, SELECTION_FIELD, webArtworkUrl } from '@shared/web-api'
import type { PickRequest, PickResult } from './pick-bridge'

export interface WebApiDeps {
  fetch: typeof fetch
  /** Opens the one SSE stream, lazily, on the first `events.on`. */
  eventSource: (url: string) => EventSource
  /** The volume browser (`pickBridge.request`). */
  pick: (request: PickRequest) => Promise<PickResult>
  /** `window.open` with no opener. */
  openWindow: (url: string) => void
  /** Called when the server answers 401 so the UI returns to the login gate. */
  onUnauthorized?: () => void
  /** Optional subscription to close the SSE stream when signed out. */
  onSignOut?: (close: () => void) => void
}

const unreachable = (message: string): IpcResult<never> => ({
  ok: false,
  error: { code: 'SERVER_UNREACHABLE', message }
})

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

  const post = async (channel: string, body: unknown): Promise<IpcResult<never>> => {
    if (!invokeAllowlist.has(channel)) throw new Error(`IPC channel not allowed: ${channel}`)
    let res: Response
    try {
      res = await deps.fetch(INVOKE_PATH + channel, {
        method: 'POST',
        headers: body === undefined ? undefined : { 'content-type': 'application/json' },
        body: body === undefined ? undefined : JSON.stringify(body)
      })
    } catch (err) {
      return unreachable(err instanceof Error ? err.message : 'fetch failed')
    }
    try {
      const body = rewriteArtwork((await res.json()) as IpcResult<never>)
      if (res.status === 401) {
        closeStream()
        deps.onUnauthorized?.()
      }
      return body
    } catch {
      if (res.status === 401) {
        closeStream()
        deps.onUnauthorized?.()
        return { ok: false, error: { code: 'UNAUTHORIZED', message: 'Authentication required' } }
      }
      // A proxy error page or a server that went away mid-response.
      return unreachable(`HTTP ${res.status}`)
    }
  }
  const invoke = ((channel: string, ...args: unknown[]) => post(channel, args[0])) as Invoke

  // One stream for every channel; the server forwards the bus as `event: <channel>`.
  let source: EventSource | null = null
  const closeStream = (): void => {
    source?.close?.()
    source = null
  }
  deps.onSignOut?.(closeStream)
  const listeners = new Map<EventChannel, Set<(payload: unknown) => void>>()
  const attach = (channel: EventChannel): void => {
    source ??= deps.eventSource(EVENTS_PATH)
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

  const api = createApiSurface(invoke, {
    files: { pathFor: () => '' },
    events: {
      on(channel, listener) {
        if (!eventAllowlist.has(channel)) throw new Error(`IPC event not allowed: ${channel}`)
        let set = listeners.get(channel)
        if (!set) {
          set = new Set()
          listeners.set(channel, set)
          attach(channel)
        }
        const l = listener as (payload: unknown) => void
        set.add(l)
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
      },
      chooseOutputDir: async () => {
        const picked = await deps.pick({ mode: 'output' })
        if (typeof picked !== 'string') return { ok: true, data: { path: null } }
        return post('dialog:choose-output-dir', select({}, picked))
      }
    }
  }
}
