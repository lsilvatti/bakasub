import { describe, expect, it, vi } from 'vitest'
import { PickBridge } from './pick-bridge'
import { createWebApi, rewriteArtwork, type WebApiDeps } from './web-api'

type Call = { url: string; body: unknown }

interface Setup {
  api: ReturnType<typeof createWebApi>
  calls: Call[]
  bridge: PickBridge
  eventSource: ReturnType<typeof vi.fn>
  fire: (channel: string, payload: unknown) => void
  openWindow: ReturnType<typeof vi.fn>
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
    return new Response(typeof out === 'string' ? out : JSON.stringify(out))
  }) as unknown as typeof globalThis.fetch
  const handlers = new Map<string, (e: MessageEvent) => void>()
  const source = {
    addEventListener: vi.fn((name: string, h: (e: MessageEvent) => void) => handlers.set(name, h))
  }
  const eventSource = vi.fn(() => source as unknown as EventSource)
  const bridge = new PickBridge()
  const openWindow = vi.fn()
  const deps: WebApiDeps = {
    fetch,
    eventSource,
    pick: (r) => bridge.request(r),
    openWindow
  }
  const fire = (channel: string, payload: unknown): void =>
    handlers.get(channel)?.({ data: JSON.stringify(payload) } as MessageEvent)
  return { api: createWebApi(deps), calls, bridge, eventSource, fire, openWindow }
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
      data: [{ media: { posterUrl: 'bakasub-media://tmdb/w92/p.jpg', title: 'X' } }]
    }))
    expect(await api.jobs.list()).toEqual({
      ok: true,
      data: [{ media: { posterUrl: '/artwork/tmdb/w92/p.jpg', title: 'X' } }]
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
    const out = api.dialog.chooseOutputDir()
    // A second dialog replaces the first, which resolves as cancelled.
    const folder = api.dialog.openFolder()
    expect(await out).toEqual({ ok: true, data: { path: null } })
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
      onUnauthorized
    })
    api.events.on('jobs:progress', vi.fn())
    const res = await api.jobs.list()
    expect(res).toMatchObject({ ok: false, error: { code: 'UNAUTHORIZED' } })
    expect(onUnauthorized).toHaveBeenCalledTimes(1)
    expect(close).toHaveBeenCalledTimes(1)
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
