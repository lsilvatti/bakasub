import { existsSync, mkdtempSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { OpenSubtitlesAuth, OpenSubtitlesFile } from './opensubtitles-client'
import { isAllowedDownloadLink, SubtitleSourceService } from './subtitle-source.service'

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
}): {
  service: SubtitleSourceService
  search: ReturnType<typeof vi.fn>
  requestDownload: ReturnType<typeof vi.fn>
  fetch: ReturnType<typeof vi.fn>
  cacheDir: string
} {
  const search = vi.fn(async (p: { moviehash?: string }) =>
    p.moviehash ? (o.byHash ?? []) : (o.byQuery ?? [])
  )
  const requestDownload = vi.fn(async () => ({ link: o.link ?? LINK, remaining: 9 }))
  const fetch = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async (url) =>
    o.route ? o.route(url) : new Response((o.body ?? SRT) as BodyInit, { status: o.status ?? 200 })
  )
  const cacheDir = join(dir, 'cache')
  return {
    service: new SubtitleSourceService({
      client: { search, requestDownload } as never,
      session: {
        run: (call: (a?: OpenSubtitlesAuth) => Promise<unknown>) => call(undefined)
      } as never,
      cacheDir,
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
