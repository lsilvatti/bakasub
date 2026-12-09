import { describe, expect, it, vi } from 'vitest'
import { PickBridge } from './pick-bridge'
import {
  createWebApi,
  filenameFromDisposition,
  reopenDelay,
  rewriteArtwork,
  type WebApiDeps
} from './web-api'
import type { StreamStatus } from './stream-status'

type Call = { url: string; body: unknown }

interface Setup {
  api: ReturnType<typeof createWebApi>
  calls: Call[]
  bridge: PickBridge
  eventSource: ReturnType<typeof vi.fn>
  fire: (channel: string, payload: unknown) => void
  openWindow: ReturnType<typeof vi.fn>
  download: ReturnType<typeof vi.fn>
}

function setup(
  respond: (url: string, body: unknown) => unknown = () => ({ ok: true, data: {} })
): Setup {
  const calls: Call[] = []
  const fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    const body = init?.body ? (JSON.parse(String(init.body)) as unknown) : undefined
    calls.push({ url: String(url), body })
    const out = respond(String(url), body)
    if (out instanceof Error) throw out
    if (out instanceof Response) return out
    return new Response(typeof out === 'string' ? out : JSON.stringify(out))
  }) as unknown as typeof globalThis.fetch
  const handlers = new Map<string, (e: MessageEvent) => void>()
  const source = {
    addEventListener: vi.fn((name: string, h: (e: MessageEvent) => void) => handlers.set(name, h))
  }
  const eventSource = vi.fn(() => source as unknown as EventSource)
  const bridge = new PickBridge()
  const openWindow = vi.fn()
  const download = vi.fn()
  const deps: WebApiDeps = {
    fetch,
    eventSource,
    pick: (r) => bridge.request(r),
    openWindow,
    download
  }
  const fire = (channel: string, payload: unknown): void =>
    handlers.get(channel)?.({ data: JSON.stringify(payload) } as MessageEvent)
  return { api: createWebApi(deps), calls, bridge, eventSource, fire, openWindow, download }
}

describe('createWebApi', () => {
  it('posts each call to /api/invoke/<channel> and returns the envelope', async () => {
    const { api, calls } = setup(() => ({ ok: true, data: { id: 'j1' } }))
    expect(await api.jobs.get('j1')).toEqual({ ok: true, data: { id: 'j1' } })
    expect(await api.app.getInfo()).toMatchObject({ ok: true })
    expect(calls).toEqual([
      { url: '/api/invoke/jobs:get', body: { id: 'j1' } },
      { url: '/api/invoke/app:get-info', body: undefined }
    ])
  })

  it('forwards integration calls to /api/invoke/integrations:* with the IPC shape', async () => {
    const { api, calls } = setup(() => ({
      ok: true,
      data: { enabled: false, url: '', pathMappings: [], hasKey: false }
    }))
    await api.integrations.list()
    await api.integrations.get('jellyfin')
    await api.integrations.set({ id: 'jellyfin', enabled: true, url: 'http://localhost:8096' })
    await api.integrations.clearKey('jellyfin')
    await api.integrations.jellyfinTest()
    await api.integrations.jellyfinFolders()
    await api.integrations.jellyfinRefresh()
    await api.integrations.bazarrTest()
    await api.integrations.sonarrTest()
    await api.integrations.sonarrFolders()
    await api.integrations.sonarrTags()
    await api.integrations.radarrTest()
    await api.integrations.radarrFolders()
    await api.integrations.radarrTags()
    await api.integrations.lastAttempt('jellyfin')
    await api.library.sonarrSeries({ targetLang: 'pt-BR', visibleIds: [12] })
    await api.library.sonarrSeriesDetail({ seriesId: 12 })
    await api.library.sonarrPrioritize([12, 13])
    await api.library.radarrMovies({ refresh: true })
    await api.library.radarrMovieDetail({ movieId: 77 })
    await api.library.radarrPrioritize([77])
    await api.media.findByTvdb(424536)
    expect(calls).toEqual([
      { url: '/api/invoke/integrations:list', body: undefined },
      { url: '/api/invoke/integrations:get', body: { id: 'jellyfin' } },
      {
        url: '/api/invoke/integrations:set',
        body: { id: 'jellyfin', enabled: true, url: 'http://localhost:8096' }
      },
      { url: '/api/invoke/integrations:clear-key', body: { id: 'jellyfin' } },
      { url: '/api/invoke/integrations:jellyfin-test', body: undefined },
      { url: '/api/invoke/integrations:jellyfin-folders', body: undefined },
      { url: '/api/invoke/integrations:jellyfin-refresh', body: undefined },
      { url: '/api/invoke/integrations:bazarr-test', body: undefined },
      { url: '/api/invoke/integrations:sonarr-test', body: undefined },
      { url: '/api/invoke/integrations:sonarr-folders', body: undefined },
      { url: '/api/invoke/integrations:sonarr-tags', body: undefined },
      { url: '/api/invoke/integrations:radarr-test', body: undefined },
      { url: '/api/invoke/integrations:radarr-folders', body: undefined },
      { url: '/api/invoke/integrations:radarr-tags', body: undefined },
      { url: '/api/invoke/integrations:last-attempt', body: { id: 'jellyfin' } },
      { url: '/api/invoke/library:sonarr-series', body: { targetLang: 'pt-BR', visibleIds: [12] } },
      { url: '/api/invoke/library:sonarr-series-detail', body: { seriesId: 12 } },
      { url: '/api/invoke/library:sonarr-prioritize', body: { seriesIds: [12, 13] } },
      { url: '/api/invoke/library:radarr-movies', body: { refresh: true } },
      { url: '/api/invoke/library:radarr-movie-detail', body: { movieId: 77 } },
      { url: '/api/invoke/library:radarr-prioritize', body: { movieIds: [77] } },
      { url: '/api/invoke/media:find-by-tvdb', body: { tvdbId: 424536 } }
    ])
  })

  it('turns a dead server or a non-JSON answer into SERVER_UNREACHABLE', async () => {
    const down = setup(() => new TypeError('Failed to fetch'))
    expect(await down.api.jobs.list()).toMatchObject({
      ok: false,
      error: { code: 'SERVER_UNREACHABLE' }
    })
    const proxy = setup(() => '<html>502</html>')
    expect(await proxy.api.jobs.list()).toMatchObject({
      ok: false,
      error: { code: 'SERVER_UNREACHABLE' }
    })
  })

  it('rewrites artwork URLs in results and events', async () => {
    const { api, fire } = setup(() => ({
      ok: true,
      data: [
        {
          media: { posterUrl: 'bakasub-media://tmdb/w92/p.jpg', title: 'X' },
          arrPoster: 'bakasub-media://sonarr/12/poster',
          arrFanart: 'bakasub-media://radarr/77/fanart'
        }
      ]
    }))
    expect(await api.jobs.list()).toEqual({
      ok: true,
      data: [
        {
          media: { posterUrl: '/artwork/tmdb/w92/p.jpg', title: 'X' },
          arrPoster: '/artwork/sonarr/12/poster',
          arrFanart: '/artwork/radarr/77/fanart'
        }
      ]
    })
    const seen: unknown[] = []
    api.events.on('jobs:progress', (p) => seen.push(p))
    fire('jobs:progress', { id: 'a', media: { backdropUrl: 'bakasub-media://tmdb/w1280/b.jpg' } })
    expect(seen).toEqual([{ id: 'a', media: { backdropUrl: '/artwork/tmdb/w1280/b.jpg' } }])
  })

  it('opens one event stream for every channel and unsubscribes', () => {
    const { api, eventSource, fire } = setup()
    const a = vi.fn()
    const b = vi.fn()
    const off = api.events.on('jobs:progress', a)
    api.events.on('sidecars:changed', b)
    expect(eventSource).toHaveBeenCalledTimes(1)
    expect(eventSource).toHaveBeenCalledWith('/api/events')
    off()
    fire('jobs:progress', { id: 'x' })
    fire('sidecars:changed', {})
    expect(a).not.toHaveBeenCalled()
    expect(b).toHaveBeenCalledWith({})
    expect(() => api.events.on('nope' as never, a)).toThrow()
  })

  it('sends the volume browser selection with the dialog call', async () => {
    const { api, bridge, calls } = setup((_url, body) => ({
      ok: true,
      data: { paths: (body as { selection: string[] }).selection }
    }))
    const call = api.dialog.openFiles('media', true)
    expect(bridge.current()?.request).toEqual({ mode: 'files', kind: 'media', multiple: true })
    bridge.current()!.resolve(['/media/a.mkv', '/media/b.mkv'])
    expect(await call).toEqual({ ok: true, data: { paths: ['/media/a.mkv', '/media/b.mkv'] } })
    expect(calls).toEqual([
      {
        url: '/api/invoke/dialog:open-files',
        body: { kind: 'media', multiple: true, selection: ['/media/a.mkv', '/media/b.mkv'] }
      }
    ])
  })

  it('a cancelled pick never reaches the server', async () => {
    const { api, bridge, calls } = setup()
    const files = api.dialog.openFiles('subtitle')
    bridge.current()!.resolve(null)
    expect(await files).toEqual({ ok: true, data: { paths: [] } })
    const first = api.dialog.openFolder()
    // A second dialog replaces the first, which resolves as cancelled.
    const folder = api.dialog.openFolder()
    expect(await first).toEqual({ ok: true, data: { path: null } })
    bridge.current()!.resolve('/media/Show')
    await folder
    expect(calls).toEqual([
      { url: '/api/invoke/dialog:open-folder', body: { selection: '/media/Show' } }
    ])
  })

  it('opens web links in a new tab and refuses other schemes; no file paths', async () => {
    const { api, openWindow, calls } = setup()
    expect(await api.app.openExternal('https://openrouter.ai/settings/credits')).toEqual({
      ok: true,
      data: { opened: true }
    })
    expect(openWindow).toHaveBeenCalledWith('https://openrouter.ai/settings/credits')
    expect(await api.app.openExternal('file:///etc/passwd')).toMatchObject({
      ok: false,
      error: { code: 'URL_NOT_ALLOWED' }
    })
    expect(calls).toEqual([])
    expect(api.files.pathFor(new File([], 'a.mkv'))).toBe('')
  })

  it('calls onUnauthorized and closes the event stream on HTTP 401', async () => {
    const close = vi.fn()
    const onUnauthorized = vi.fn()
    const fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ ok: false, error: { code: 'UNAUTHORIZED', message: 'nope' } }),
          { status: 401 }
        )
    ) as unknown as typeof globalThis.fetch
    const eventSource = vi.fn(
      () => ({ addEventListener: vi.fn(), close }) as unknown as EventSource
    )
    const bridge = new PickBridge()
    const api = createWebApi({
      fetch,
      eventSource,
      pick: (r) => bridge.request(r),
      openWindow: vi.fn(),
      download: vi.fn(),
      onUnauthorized
    })
    api.events.on('jobs:progress', vi.fn())
    const res = await api.jobs.list()
    expect(res).toMatchObject({ ok: false, error: { code: 'UNAUTHORIZED' } })
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
  })

  it('reopens the event stream after sign-out and re-attaches surviving channels', () => {
    let signOut: () => void = () => {}
    const sources: { handlers: Map<string, (e: MessageEvent) => void>; close: () => void }[] = []
    const eventSource = vi.fn(() => {
      const handlers = new Map<string, (e: MessageEvent) => void>()
      const close = vi.fn()
      sources.push({ handlers, close })
      return {
        addEventListener: (name: string, h: (e: MessageEvent) => void) => handlers.set(name, h),
        close
      } as unknown as EventSource
    })
    const bridge = new PickBridge()
    const api = createWebApi({
      fetch: vi.fn() as unknown as typeof globalThis.fetch,
      eventSource,
      pick: (r) => bridge.request(r),
      openWindow: vi.fn(),
      download: vi.fn(),
      onSignOut: (fn) => {
        signOut = fn
      }
    })
    const fire = (channel: string, payload: unknown): void =>
      sources.at(-1)!.handlers.get(channel)?.({ data: JSON.stringify(payload) } as MessageEvent)

    const survivor = vi.fn()
    const offJobs = api.events.on('jobs:progress', vi.fn())
    api.events.on('logs:entry', survivor)
    offJobs()
    signOut()
    expect(sources[0]!.close).toHaveBeenCalledTimes(1)

    const jobs = vi.fn()
    api.events.on('jobs:progress', jobs)
    expect(eventSource).toHaveBeenCalledTimes(2)
    fire('jobs:progress', { id: 'j1' })
    fire('logs:entry', { msg: 'ready' })
    expect(jobs).toHaveBeenCalledWith({ id: 'j1' })
    expect(survivor).toHaveBeenCalledWith({ msg: 'ready' })
    expect(survivor).toHaveBeenCalledTimes(1)
  })

  describe('reconnection', () => {
    interface FakeSource {
      handlers: Map<string, (e: MessageEvent) => void>
      close: ReturnType<typeof vi.fn>
      readyState: number
      emit: (name: string, data?: unknown) => void
    }

    function stream(): {
      api: ReturnType<typeof createWebApi>
      sources: FakeSource[]
      statuses: StreamStatus[]
      onResync: ReturnType<typeof vi.fn>
      timers: { fn: () => void; ms: number; cleared: boolean }[]
      signOut: () => void
    } {
      const sources: FakeSource[] = []
      const statuses: StreamStatus[] = []
      const timers: { fn: () => void; ms: number; cleared: boolean }[] = []
      const onResync = vi.fn()
      let signOut: () => void = () => {}
      const eventSource = vi.fn(() => {
        const handlers = new Map<string, (e: MessageEvent) => void>()
        const src: FakeSource = {
          handlers,
          close: vi.fn(),
          readyState: 0,
          emit: (name, data) =>
            handlers.get(name)?.({ data: JSON.stringify(data ?? null) } as MessageEvent)
        }
        sources.push(src)
        return {
          addEventListener: (name: string, h: (e: MessageEvent) => void) => handlers.set(name, h),
          close: src.close,
          get readyState() {
            return src.readyState
          }
        } as unknown as EventSource
      })
      const bridge = new PickBridge()
      const api = createWebApi({
        fetch: vi.fn() as unknown as typeof globalThis.fetch,
        eventSource,
        pick: (r) => bridge.request(r),
        openWindow: vi.fn(),
        download: vi.fn(),
        onSignOut: (fn) => {
          signOut = fn
        },
        onStreamStatus: (s) => statuses.push(s),
        onResync,
        setTimeout: (fn, ms) => {
          const t = { fn, ms, cleared: false }
          timers.push(t)
          return t
        },
        clearTimeout: (h) => {
          ;(h as { cleared: boolean }).cleared = true
        }
      })
      return { api, sources, statuses, onResync, timers, signOut: () => signOut() }
    }

    it('reports connected on the first open without resyncing', () => {
      const { api, sources, statuses, onResync } = stream()
      api.events.on('jobs:progress', vi.fn())
      sources[0]!.emit('open')
      expect(statuses).toEqual(['connected'])
      expect(onResync).not.toHaveBeenCalled()
    })

    it('resyncs when the browser reconnects the same stream after a drop', () => {
      const { api, sources, statuses, onResync, timers } = stream()
      api.events.on('jobs:progress', vi.fn())
      sources[0]!.emit('open')
      sources[0]!.emit('error') // readyState CONNECTING: the browser retries on its own
      expect(statuses.at(-1)).toBe('reconnecting')
      expect(timers).toHaveLength(0)
      sources[0]!.emit('open')
      expect(statuses.at(-1)).toBe('connected')
      expect(onResync).toHaveBeenCalledTimes(1)
      expect(sources).toHaveLength(1)
    })

    it('reopens a stream the browser closed, re-attaches channels and resyncs', () => {
      const { api, sources, statuses, onResync, timers } = stream()
      const jobs = vi.fn()
      api.events.on('jobs:progress', jobs)
      sources[0]!.emit('open')
      sources[0]!.readyState = 2 // CLOSED, e.g. a 502 from a proxy while the server restarts
      sources[0]!.emit('error')
      expect(sources[0]!.close).toHaveBeenCalledTimes(1)
      expect(statuses.at(-1)).toBe('reconnecting')
      expect(timers.map((t) => t.ms)).toEqual([1_000])

      // Subscribing while the reopen is pending does not open a stream ahead of it.
      api.events.on('logs:entry', vi.fn())
      expect(sources).toHaveLength(1)

      timers[0]!.fn()
      expect(sources).toHaveLength(2)
      expect([...sources[1]!.handlers.keys()]).toEqual(
        expect.arrayContaining(['jobs:progress', 'logs:entry', 'open', 'error'])
      )
      sources[1]!.emit('open')
      expect(onResync).toHaveBeenCalledTimes(1)
      expect(statuses.at(-1)).toBe('connected')
      sources[1]!.emit('jobs:progress', { id: 'j1' })
      expect(jobs).toHaveBeenCalledWith({ id: 'j1' })
      // Events of the dropped stream are ignored.
      sources[0]!.emit('open')
      expect(onResync).toHaveBeenCalledTimes(1)
    })

    it('backs off between reopen attempts and resets after a successful open', () => {
      const { api, sources, timers } = stream()
      api.events.on('jobs:progress', vi.fn())
      for (let i = 0; i < 3; i++) {
        sources.at(-1)!.readyState = 2
        sources.at(-1)!.emit('error')
        timers.at(-1)!.fn()
      }
      expect(timers.map((t) => t.ms)).toEqual([1_000, 2_000, 4_000])
      sources.at(-1)!.emit('open')
      sources.at(-1)!.readyState = 2
      sources.at(-1)!.emit('error')
      expect(timers.at(-1)!.ms).toBe(1_000)
      expect(reopenDelay(20)).toBe(30_000)
    })

    it('sign-out cancels a pending reopen and reports idle', () => {
      const { api, sources, statuses, timers, signOut } = stream()
      api.events.on('jobs:progress', vi.fn())
      sources[0]!.readyState = 2
      sources[0]!.emit('error')
      signOut()
      expect(timers[0]!.cleared).toBe(true)
      expect(statuses.at(-1)).toBe('idle')
    })
  })

  it('reopens the event stream after a 401 when a channel subscribes again', async () => {
    const fetch = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ ok: false, error: { code: 'UNAUTHORIZED', message: 'nope' } }),
          { status: 401 }
        )
    ) as unknown as typeof globalThis.fetch
    const eventSource = vi.fn(
      () => ({ addEventListener: vi.fn(), close: vi.fn() }) as unknown as EventSource
    )
    const bridge = new PickBridge()
    const api = createWebApi({
      fetch,
      eventSource,
      pick: (r) => bridge.request(r),
      openWindow: vi.fn(),
      download: vi.fn()
    })
    const off = api.events.on('library:coverage-updated', vi.fn())
    await api.jobs.list()
    off()
    api.events.on('library:coverage-updated', vi.fn())
    expect(eventSource).toHaveBeenCalledTimes(2)
  })

  it('downloads exported logs via GET /api/logs/export', async () => {
    const { api, calls, download } = setup(
      () =>
        new Response('{"msg":"ready"}\n', {
          status: 200,
          headers: {
            'content-type': 'text/plain; charset=utf-8',
            'content-disposition': 'attachment; filename="bakasub-logs-2026-12-02.log"'
          }
        })
    )
    expect(await api.logs.export()).toEqual({
      ok: true,
      data: { path: 'bakasub-logs-2026-12-02.log' }
    })
    expect(calls).toEqual([{ url: '/api/logs/export', body: undefined }])
    expect(download).toHaveBeenCalledWith(
      'bakasub-logs-2026-12-02.log',
      '{"msg":"ready"}\n',
      'text/plain; charset=utf-8'
    )
  })

  it('downloads exported presets via POST /api/presets/export and handles errors', async () => {
    const { api, calls, download } = setup(
      () =>
        new Response('{"format":"bakasub-presets"}\n', {
          status: 200,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'content-disposition':
              'attachment; filename="Serie.json"; filename*=UTF-8\'\'S%C3%A9rie.json',
            'x-preset-count': '1'
          }
        })
    )
    expect(await api.presets.export(['p1'])).toEqual({
      ok: true,
      data: { path: 'Série.json', count: 1 }
    })
    expect(calls).toEqual([{ url: '/api/presets/export', body: { ids: ['p1'] } }])
    expect(download).toHaveBeenCalledWith(
      'Série.json',
      '{"format":"bakasub-presets"}\n',
      'application/json; charset=utf-8'
    )

    const missing = setup(
      () =>
        new Response(
          JSON.stringify({ ok: false, error: { code: 'PRESET_NOT_FOUND', message: 'gone' } }),
          { status: 422 }
        )
    )
    expect(await missing.api.presets.export(['nope'])).toMatchObject({
      ok: false,
      error: { code: 'PRESET_NOT_FOUND' }
    })
    expect(missing.download).not.toHaveBeenCalled()
  })

  it('handles 401 and network errors on export downloads', async () => {
    const onUnauthorized = vi.fn()
    const close = vi.fn()
    const api = createWebApi({
      fetch: vi.fn(
        async () =>
          new Response(
            JSON.stringify({ ok: false, error: { code: 'UNAUTHORIZED', message: 'nope' } }),
            { status: 401 }
          )
      ) as unknown as typeof globalThis.fetch,
      eventSource: vi.fn(() => ({ addEventListener: vi.fn(), close }) as unknown as EventSource),
      pick: vi.fn(),
      openWindow: vi.fn(),
      download: vi.fn(),
      onUnauthorized
    })
    api.events.on('jobs:progress', vi.fn())
    expect(await api.logs.export()).toMatchObject({ ok: false, error: { code: 'UNAUTHORIZED' } })
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)

    const down = setup(() => new TypeError('Failed to fetch'))
    expect(await down.api.presets.export(['a'])).toMatchObject({
      ok: false,
      error: { code: 'SERVER_UNREACHABLE' }
    })
  })
})

describe('filenameFromDisposition', () => {
  it('prefers RFC 5987 UTF-8 filename* and falls back cleanly', () => {
    expect(
      filenameFromDisposition(
        'attachment; filename="Serie.json"; filename*=UTF-8\'\'S%C3%A9rie.json',
        'fallback.json'
      )
    ).toBe('Série.json')
    expect(filenameFromDisposition('attachment; filename="a.log"', 'fallback.log')).toBe('a.log')
    expect(filenameFromDisposition(null, 'fallback.log')).toBe('fallback.log')
  })
})

describe('rewriteArtwork', () => {
  it('leaves everything else untouched', () => {
    expect(rewriteArtwork({ a: 1, b: null, c: ['x', true], d: 'https://x/y.jpg' })).toEqual({
      a: 1,
      b: null,
      c: ['x', true],
      d: 'https://x/y.jpg'
    })
  })
})
