import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  realpathSync,
  statSync,
  utimesSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { AppError } from '../errors'
import type { OpenSubtitlesAuth, OpenSubtitlesFile } from './opensubtitles-client'
import type { RunOptions } from './opensubtitles-session'
import {
  isAllowedDownloadLink,
  SubtitleSourceService,
  SUBTITLE_CACHE_LIMITS
} from './subtitle-source.service'

const SRT = '1\n00:00:01,000 --> 00:00:02,000\nHello there.\n'
const LINK = 'https://www.opensubtitles.com/download/abc/file.srt'

const file = (fileId: number, over: Partial<OpenSubtitlesFile> = {}): OpenSubtitlesFile => ({
  fileId,
  release: `release-${fileId}`,
  language: 'en',
  downloads: 0,
  hashMatch: false,
  hearingImpaired: false,
  machineTranslated: false,
  trusted: false,
  ...over
})

let dir: string
let video: string
beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bakasub-os-')))
  video = join(dir, '[Group] Some Show - S02E07 [1080p].mkv')
  writeFileSync(video, 'mkv')
})

function setup(o: {
  byHash?: OpenSubtitlesFile[]
  byQuery?: OpenSubtitlesFile[]
  hash?: string | null
  link?: string
  body?: string | Uint8Array
  status?: number
  route?: (url: string) => Response
  run?: (call: (a?: OpenSubtitlesAuth) => Promise<unknown>, o?: RunOptions) => Promise<unknown>
  searchImpl?: (p: { moviehash?: string }) => Promise<OpenSubtitlesFile[]>
  requestDownloadImpl?: () => Promise<{ link: string; remaining?: number }>
  now?: () => number
}): {
  service: SubtitleSourceService
  search: ReturnType<typeof vi.fn>
  requestDownload: ReturnType<typeof vi.fn>
  fetch: ReturnType<typeof vi.fn>
  cacheDir: string
} {
  const search = vi.fn(
    o.searchImpl ??
      (async (p: { moviehash?: string }) => (p.moviehash ? (o.byHash ?? []) : (o.byQuery ?? [])))
  )
  const requestDownload = vi.fn(
    o.requestDownloadImpl ?? (async () => ({ link: o.link ?? LINK, remaining: 9 }))
  )
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) =>
    o.route ? o.route(url) : new Response((o.body ?? SRT) as BodyInit, { status: o.status ?? 200 })
  )
  const cacheDir = join(dir, 'cache')
  return {
    service: new SubtitleSourceService({
      client: { search, requestDownload } as never,
      session: {
        run: o.run ?? ((call: (a?: OpenSubtitlesAuth) => Promise<unknown>) => call(undefined))
      } as never,
      cacheDir,
      ...(o.now ? { now: o.now } : {}),
      hash: async () => (o.hash === undefined ? 'abcdef0123456789' : o.hash),
      fetch: fetch as unknown as typeof globalThis.fetch
    }),
    search,
    requestDownload,
    fetch,
    cacheDir
  }
}

describe('search', () => {
  it('no query: title, season and episode come from the file name; searches by hash and by title', async () => {
    const { service, search } = setup({})
    const r = await service.search({ videoPath: video, languages: ['pt-BR', 'pt-br', 'en'] })
    expect(r).toMatchObject({ query: 'Some Show', season: 2, episode: 7, results: [] })
    expect(search).toHaveBeenCalledTimes(2)
    expect(search.mock.calls.map((c) => c[0])).toEqual([
      { moviehash: 'abcdef0123456789', languages: ['pt-br', 'en'] },
      { query: 'Some Show', languages: ['pt-br', 'en'], season: 2, episode: 7 }
    ])
  })

  it('with a user query, season and episode are only the requested ones', async () => {
    const { service, search } = setup({})
    const r = await service.search({ videoPath: video, query: ' Other Title ', languages: [] })
    expect(r.query).toBe('Other Title')
    expect(r).not.toHaveProperty('season')
    expect(search.mock.calls[1][0]).toEqual({
      query: 'Other Title',
      languages: [],
      season: undefined,
      episode: undefined
    })
  })

  it('no hash (small or unreadable file): searches by title only', async () => {
    const { service, search } = setup({ hash: null })
    await service.search({ videoPath: video, languages: [] })
    expect(search).toHaveBeenCalledTimes(1)
  })

  it('merges without duplicates, flags hash matches and ranks the most useful first', async () => {
    const { service } = setup({
      byHash: [file(1, { downloads: 3, hashMatch: true })],
      byQuery: [
        file(1, { downloads: 3 }),
        file(2, { downloads: 900, machineTranslated: true }),
        file(3, { downloads: 10 }),
        file(4, { downloads: 5, trusted: true }),
        file(5, { downloads: 50, language: 'pt-br' })
      ]
    })
    const { results } = await service.search({ videoPath: video, languages: [] })
    expect(results.map((r) => r.fileId)).toEqual([1, 4, 5, 3, 2])
    expect(results[0].hashMatch).toBe(true)
    expect(results[1].hashMatch).toBe(false)
    expect(results.find((r) => r.fileId === 5)?.language).toBe('pt-BR')
  })

  it('a hash search result the API did not confirm gets no flag and no ranking boost', async () => {
    const { service } = setup({
      byHash: [file(1, { downloads: 1 }), file(2, { downloads: 2, hashMatch: true })],
      byQuery: [file(1, { downloads: 1 }), file(3, { downloads: 900 })]
    })
    const { results } = await service.search({ videoPath: video, languages: [] })
    expect(results.map((r) => [r.fileId, r.hashMatch])).toEqual([
      [2, true],
      [3, false],
      [1, false]
    ])
  })

  it('the video goes through the path guard', async () => {
    const { service, search } = setup({})
    await expect(
      service.search({ videoPath: join(dir, 'nope.mkv'), languages: [] })
    ).rejects.toMatchObject({ code: 'INVALID_PATH' })
    await expect(
      service.search({ videoPath: join(dir, 'x.srt'), languages: [] })
    ).rejects.toMatchObject({ code: 'INVALID_PATH', message: 'extension' })
    expect(search).not.toHaveBeenCalled()
  })
})

describe('search resilience', () => {
  it('passes the caller signal to the session, both searches, as an optional-account call', async () => {
    const seen: RunOptions[] = []
    const { service } = setup({
      run: (call, opts) => {
        seen.push(opts!)
        return call(undefined)
      }
    })
    const ctl = new AbortController()
    await service.search({ videoPath: video, languages: [] }, ctl.signal)
    expect(seen).toHaveLength(2)
    for (const opts of seen) {
      expect(opts.signal).toBe(ctl.signal)
      expect(opts.optionalAuth).toBeTypeOf('function')
    }
  })

  it('a failed account login is reported once in the response, with its code', async () => {
    const { service } = setup({
      byQuery: [file(1)],
      run: (call, opts) => {
        opts?.optionalAuth?.(new AppError('OPENSUBTITLES_AUTH', 'password changed'))
        return call(undefined)
      }
    })
    const r = await service.search({ videoPath: video, languages: [] })
    expect(r.accountError).toBe('OPENSUBTITLES_AUTH')
    expect(r.results.map((x) => x.fileId)).toEqual([1])

    const ok = setup({ byQuery: [file(1)] })
    expect(await ok.service.search({ videoPath: video, languages: [] })).not.toHaveProperty(
      'accountError'
    )
  })

  it('a transient error on the hash search keeps the title results', async () => {
    const { service } = setup({
      searchImpl: async (p) =>
        p.moviehash
          ? Promise.reject(new AppError('OPENSUBTITLES_UNAVAILABLE', '503'))
          : [file(2), file(3)]
    })
    const r = await service.search({ videoPath: video, languages: [] })
    expect(r.results.map((x) => x.fileId)).toEqual([2, 3])
  })

  it('a failed title search keeps the hash results; with nothing by hash its error surfaces', async () => {
    const hashOnly = setup({
      searchImpl: async (p) =>
        p.moviehash
          ? [file(9, { hashMatch: true })]
          : Promise.reject(new AppError('NETWORK', 'reset'))
    })
    const r = await hashOnly.service.search({ videoPath: video, languages: [] })
    expect(r.results.map((x) => x.fileId)).toEqual([9])

    const nothing = setup({
      searchImpl: async (p) => (p.moviehash ? [] : Promise.reject(new AppError('NETWORK', 'reset')))
    })
    await expect(nothing.service.search({ videoPath: video, languages: [] })).rejects.toMatchObject(
      { code: 'NETWORK' }
    )

    const both = setup({
      searchImpl: async (p) =>
        Promise.reject(new AppError(p.moviehash ? 'OPENSUBTITLES_UNAVAILABLE' : 'NETWORK', 'x'))
    })
    await expect(both.service.search({ videoPath: video, languages: [] })).rejects.toMatchObject({
      code: 'NETWORK'
    })
  })

  it('an aborted search fails with CANCELLED even when one side answered', async () => {
    const ctl = new AbortController()
    const { service } = setup({
      searchImpl: async (p) => {
        if (p.moviehash) return [file(1)]
        ctl.abort()
        throw new AppError('CANCELLED', 'stop')
      }
    })
    await expect(
      service.search({ videoPath: video, languages: [] }, ctl.signal)
    ).rejects.toMatchObject({ code: 'CANCELLED' })
  })
})

describe('concurrent downloads', () => {
  function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
    let resolve!: (v: T) => void
    const promise = new Promise<T>((r) => (resolve = r))
    return { promise, resolve }
  }

  it('two simultaneous clicks spend one POST /download and leave one clean file', async () => {
    const gate = deferred<{ link: string; remaining: number }>()
    const { service, requestDownload, fetch, cacheDir } = setup({
      requestDownloadImpl: () => gate.promise
    })
    const a = service.download(42)
    const b = service.download(42)
    await vi.waitFor(() => expect(requestDownload).toHaveBeenCalledTimes(1))
    gate.resolve({ link: LINK, remaining: 4 })
    const [ra, rb] = await Promise.all([a, b])
    expect(ra).toEqual(rb)
    expect(ra).toMatchObject({ cached: false, remaining: 4 })
    expect(requestDownload).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(readdirSync(cacheDir)).toEqual(['42.srt'])
  })

  it('one caller giving up does not cancel the download for the other', async () => {
    const gate = deferred<{ link: string; remaining: number }>()
    let quotaSignal: AbortSignal | undefined
    const { service, requestDownload, cacheDir } = setup({
      requestDownloadImpl: () => gate.promise
    })
    requestDownload.mockImplementationOnce((_id: number, _a: unknown, s: AbortSignal) => {
      quotaSignal = s
      return gate.promise
    })
    const first = new AbortController()
    const a = service.download(43, first.signal)
    const b = service.download(43, new AbortController().signal)
    await vi.waitFor(() => expect(quotaSignal).toBeDefined())
    first.abort()
    await expect(a).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(quotaSignal!.aborted).toBe(false)
    gate.resolve({ link: LINK, remaining: 3 })
    await expect(b).resolves.toMatchObject({ cached: false })
    expect(readdirSync(cacheDir)).toEqual(['43.srt'])
  })

  it('the temporary file is never the shared fixed name another download could be writing', async () => {
    const { service, cacheDir } = setup({})
    // The old fixed name, held by another writer: a download using it would fail or clobber it.
    mkdirSync(join(cacheDir, '50.srt.partial'), { recursive: true })
    await expect(service.download(50)).resolves.toMatchObject({ cached: false })
    expect(readdirSync(cacheDir).sort()).toEqual(['50.srt', '50.srt.partial'])
  })

  it('a cache hit refreshes the file time used by the cache pruning', async () => {
    const { service, cacheDir } = setup({ now: () => Date.UTC(2026, 11, 9) })
    await service.download(60)
    const path = join(cacheDir, '60.srt')
    const old = new Date(Date.UTC(2026, 0, 1))
    utimesSync(path, old, old)
    await expect(service.download(60)).resolves.toMatchObject({ cached: true })
    expect(statSync(path).mtimeMs).toBe(Date.UTC(2026, 11, 9))
  })
})

describe('pruneCache', () => {
  const NOW = Date.UTC(2026, 11, 9)
  const DAY = 24 * 60 * 60 * 1000

  function seed(cacheDir: string, name: string, ageMs: number): string {
    mkdirSync(cacheDir, { recursive: true })
    const path = join(cacheDir, name)
    writeFileSync(path, SRT)
    const at = new Date(NOW - ageMs)
    utimesSync(path, at, at)
    return path
  }

  it('no cache folder yet: nothing to do', async () => {
    const { service } = setup({ now: () => NOW })
    expect(await service.pruneCache(new Set())).toBe(0)
  })

  it('drops subtitles unused past the TTL and stale .partial files, never one in use', async () => {
    const { service, cacheDir } = setup({ now: () => NOW })
    seed(cacheDir, '1.srt', 31 * DAY)
    const inUse = seed(cacheDir, '2.srt', 90 * DAY)
    seed(cacheDir, '3.srt', 2 * DAY)
    seed(cacheDir, '4.srt.0000.partial', 2 * 60 * 60 * 1000)
    seed(cacheDir, '5.srt.1111.partial', 60 * 1000)
    seed(cacheDir, 'notes.txt', 400 * DAY)
    expect(await service.pruneCache(new Set([inUse]))).toBe(2)
    expect(readdirSync(cacheDir).sort()).toEqual([
      '2.srt',
      '3.srt',
      '5.srt.1111.partial',
      'notes.txt'
    ])
  })

  it('over the file limit, the least recently used go first; in-use files count but stay', async () => {
    const { service, cacheDir } = setup({ now: () => NOW })
    const limits = { ...SUBTITLE_CACHE_LIMITS, maxFiles: 3 }
    const inUse = seed(cacheDir, '10.srt', 20 * DAY)
    seed(cacheDir, '11.srt', 15 * DAY)
    seed(cacheDir, '12.srt', 10 * DAY)
    seed(cacheDir, '13.srt', 5 * DAY)
    seed(cacheDir, '14.srt', 1 * DAY)
    expect(await service.pruneCache(new Set([inUse]), limits)).toBe(2)
    expect(readdirSync(cacheDir).sort()).toEqual(['10.srt', '13.srt', '14.srt'])
  })

  it('a download in flight for that id is never pruned', async () => {
    const gate = deferred<{ link: string; remaining: number }>()
    const { service, requestDownload, cacheDir } = setup({
      now: () => NOW,
      requestDownloadImpl: () => gate.promise
    })
    // An old, broken copy that the in-flight download is about to replace.
    seed(cacheDir, '70.srt', 90 * DAY)
    writeFileSync(join(cacheDir, '70.srt'), 'not a subtitle')
    utimesSync(join(cacheDir, '70.srt'), new Date(NOW - 90 * DAY), new Date(NOW - 90 * DAY))
    const pending = service.download(70)
    await vi.waitFor(() => expect(requestDownload).toHaveBeenCalledTimes(1))
    expect(await service.pruneCache(new Set())).toBe(0)
    gate.resolve({ link: LINK, remaining: 1 })
    await expect(pending).resolves.toMatchObject({ cached: false })
  })

  function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
    let resolve!: (v: T) => void
    const promise = new Promise<T>((r) => (resolve = r))
    return { promise, resolve }
  }
})

describe('download', () => {
  it('downloads, validates and stores under the id; the second request spends no quota', async () => {
    const { service, requestDownload, fetch, cacheDir } = setup({})
    const first = await service.download(77)
    expect(first).toEqual({
      path: join(cacheDir, '77.srt'),
      name: '77.srt',
      format: 'srt',
      cached: false,
      remaining: 9
    })
    expect(readdirSync(cacheDir)).toEqual(['77.srt'])

    const second = await service.download(77)
    expect(second).toEqual({ path: first.path, name: '77.srt', format: 'srt', cached: true })
    expect(requestDownload).toHaveBeenCalledTimes(1)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('a link outside the OpenSubtitles domain is not fetched', async () => {
    const { service, fetch } = setup({ link: 'https://evil.example/file.srt' })
    await expect(service.download(1)).rejects.toMatchObject({ code: 'NETWORK' })
    expect(fetch).not.toHaveBeenCalled()
  })

  it('content the parser rejects is not cached', async () => {
    const { service, cacheDir } = setup({ body: new Uint8Array([0, 1, 2, 3, 0, 0, 255]) })
    await expect(service.download(5)).rejects.toMatchObject({ code: 'INVALID_SUBTITLE' })
    expect(existsSync(cacheDir) ? readdirSync(cacheDir) : []).toEqual([])
  })

  it('an empty response or an HTTP error fails without leaving a file', async () => {
    const empty = setup({ body: '' })
    await expect(empty.service.download(5)).rejects.toMatchObject({ code: expect.any(String) })
    const gone = setup({ status: 410 })
    await expect(gone.service.download(5)).rejects.toMatchObject({ code: 'NETWORK' })
    expect(existsSync(gone.cacheDir)).toBe(false)
  })

  it('a 5xx on the download link is the service being down', async () => {
    const down = setup({ status: 503 })
    await expect(down.service.download(5)).rejects.toMatchObject({
      code: 'OPENSUBTITLES_UNAVAILABLE'
    })
    expect(existsSync(down.cacheDir)).toBe(false)
  })
})

describe('download redirects', () => {
  const hop = (location: string | null, status = 302): Response =>
    new Response(null, { status, headers: location === null ? {} : { location } })
  const fetchedUrls = (fetch: ReturnType<typeof vi.fn>): string[] =>
    fetch.mock.calls.map((c) => c[0] as string)

  it('follows allowed hops, relative ones included, with one deadline for the chain', async () => {
    const { service, fetch, cacheDir } = setup({
      route: (url) =>
        url === LINK
          ? hop('https://dl.opensubtitles.org/a/file.srt', 301)
          : url === 'https://dl.opensubtitles.org/a/file.srt'
            ? hop('../b/file.srt', 307)
            : new Response(SRT)
    })
    await expect(service.download(3)).resolves.toMatchObject({ cached: false })
    expect(fetchedUrls(fetch)).toEqual([
      LINK,
      'https://dl.opensubtitles.org/a/file.srt',
      'https://dl.opensubtitles.org/b/file.srt'
    ])
    const inits = fetch.mock.calls.map((c) => c[1] as RequestInit)
    expect(inits.every((i) => i.redirect === 'manual')).toBe(true)
    expect(new Set(inits.map((i) => i.signal)).size).toBe(1)
    expect(readdirSync(cacheDir)).toEqual(['3.srt'])
  })

  it.each([
    ['another host', 'https://evil.example/file.srt'],
    ['plain HTTP', 'http://dl.opensubtitles.org/file.srt'],
    ['credentials', 'https://u:p@dl.opensubtitles.org/file.srt'],
    ['a relative scheme-less host', '//evil.example/file.srt']
  ])('a hop to %s is never requested and nothing is cached', async (_, location) => {
    const { service, fetch, cacheDir } = setup({
      route: (url) => (url === LINK ? hop(location) : new Response(SRT))
    })
    await expect(service.download(4)).rejects.toMatchObject({ code: 'NETWORK' })
    expect(fetchedUrls(fetch)).toEqual([LINK])
    expect(existsSync(cacheDir)).toBe(false)
  })

  it('a redirect without Location fails', async () => {
    const { service, fetch, cacheDir } = setup({ route: () => hop(null) })
    await expect(service.download(6)).rejects.toMatchObject({ code: 'NETWORK' })
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(existsSync(cacheDir)).toBe(false)
  })

  it('three hops are followed, a fourth fails', async () => {
    const chain = (hops: number) => (url: string) => {
      const n = Number(new URL(url).searchParams.get('n') ?? 0)
      return n < hops ? hop(`${LINK}?n=${n + 1}`) : new Response(SRT)
    }
    const ok = setup({ route: chain(3) })
    await expect(ok.service.download(7)).resolves.toMatchObject({ cached: false })
    expect(ok.fetch).toHaveBeenCalledTimes(4)

    const tooMany = setup({ route: chain(4) })
    await expect(tooMany.service.download(8)).rejects.toMatchObject({ code: 'NETWORK' })
    expect(tooMany.fetch).toHaveBeenCalledTimes(4)
    expect(readdirSync(tooMany.cacheDir)).not.toContain('8.srt')
  })
})

describe('isAllowedDownloadLink', () => {
  it('HTTPS only, no credentials, on opensubtitles.com/.org and subdomains', () => {
    expect(isAllowedDownloadLink('https://www.opensubtitles.com/download/x')).toBe(true)
    expect(isAllowedDownloadLink('https://dl.opensubtitles.org/x')).toBe(true)
    expect(isAllowedDownloadLink('https://opensubtitles.com/x')).toBe(true)
    expect(isAllowedDownloadLink('http://www.opensubtitles.com/x')).toBe(false)
    expect(isAllowedDownloadLink('https://opensubtitles.com.evil.example/x')).toBe(false)
    expect(isAllowedDownloadLink('https://notopensubtitles.com/x')).toBe(false)
    expect(isAllowedDownloadLink('https://user:pw@www.opensubtitles.com/x')).toBe(false)
    expect(isAllowedDownloadLink('file:///etc/passwd')).toBe(false)
    expect(isAllowedDownloadLink('not a url')).toBe(false)
  })
})
