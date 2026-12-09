import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationConfig } from '../../shared/ipc-contract'
import { ArtworkCache } from '../media-context/artwork-cache'
import {
  ArrArtworkService,
  arrArtworkUrl,
  buildMediacoverCandidates,
  extractArrKnownImages,
  parseArrArtworkUrl
} from './arr-artwork'
import { RadarrClient } from './radarr-client'
import { SonarrClient } from './sonarr-client'

interface RecordedRequest {
  method: string
  url: string
  headers: Record<string, string | string[] | undefined>
}

async function startFakeServer(
  handler: (req: RecordedRequest, res: ServerResponse) => void | Promise<void>
): Promise<{ url: string; requests: RecordedRequest[]; close: () => Promise<void> }> {
  const requests: RecordedRequest[] = []
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    req.resume()
    req.on('end', () => {
      const recorded: RecordedRequest = {
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        headers: req.headers
      }
      requests.push(recorded)
      void handler(recorded, res)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

const dirs: string[] = []
const servers: Array<{ close: () => Promise<void> }> = []

afterEach(async () => {
  while (servers.length > 0) await servers.pop()!.close()
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true })
})

function makeCacheDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'bakasub-arr-art-'))
  dirs.push(dir)
  return dir
}

describe('arr-artwork helpers', () => {
  it('parses only valid sonarr/radarr poster/fanart URLs', () => {
    expect(arrArtworkUrl('sonarr', 12, 'poster')).toBe('bakasub-media://sonarr/12/poster')
    expect(arrArtworkUrl('radarr', 77, 'fanart')).toBe('bakasub-media://radarr/77/fanart')

    expect(parseArrArtworkUrl('bakasub-media://sonarr/12/poster')).toEqual({
      service: 'sonarr',
      id: 12,
      kind: 'poster'
    })
    expect(parseArrArtworkUrl('bakasub-media://radarr/77/fanart')).toEqual({
      service: 'radarr',
      id: 77,
      kind: 'fanart'
    })

    for (const bad of [
      'bakasub-media://tmdb/w342/a.jpg',
      'bakasub-media://other/12/poster',
      'bakasub-media://sonarr/0/poster',
      'bakasub-media://sonarr/-5/poster',
      'bakasub-media://sonarr/012/poster',
      'bakasub-media://sonarr/abc/poster',
      'bakasub-media://sonarr/12/banner',
      'bakasub-media://sonarr/12/poster.jpg',
      'bakasub-media://sonarr/12/poster?foo=1',
      'bakasub-media://sonarr/12/poster#frag',
      'bakasub-media://sonarr/12/poster/../secret',
      'bakasub-media://sonarr/12/poster%2F..',
      'https://example.com/sonarr/12/poster',
      'not-a-url'
    ]) {
      expect(parseArrArtworkUrl(bad), bad).toBeNull()
    }
  })

  it('extracts poster/fanart filenames while discarding remoteUrl and unsafe paths', () => {
    const rawImages = [
      {
        coverType: 'banner',
        url: '/MediaCover/12/banner.jpg',
        remoteUrl: 'https://cdn.example/banner.jpg'
      },
      {
        coverType: 'poster',
        url: '/MediaCover/12/poster.png?lastWrite=638400',
        remoteUrl: 'https://artworks.thetvdb.com/secret.jpg'
      },
      {
        coverType: 'fanart',
        url: '/MediaCover/12/../../bad.jpg',
        remoteUrl: 'https://image.tmdb.org/t/p/original/x.jpg'
      }
    ]
    expect(extractArrKnownImages(rawImages)).toEqual({
      poster: 'poster.png',
      fanart: 'fanart.jpg'
    })
  })

  it('orders mediacover candidates with reduced variants first', () => {
    expect(buildMediacoverCandidates('poster', 'poster.jpg')).toEqual([
      'poster-250.jpg',
      'poster.jpg'
    ])
    expect(buildMediacoverCandidates('fanart', 'fanart.jpg')).toEqual([
      'fanart-360.jpg',
      'fanart.jpg'
    ])
    expect(buildMediacoverCandidates('poster', 'poster.png')).toEqual([
      'poster-250.png',
      'poster-250.jpg',
      'poster.png'
    ])
    expect(buildMediacoverCandidates('poster', 'poster-250.jpg')).toEqual([
      'poster-250.jpg',
      'poster.jpg'
    ])
  })
})

describe('ArrArtworkService', () => {
  it('fetches reduced mediacover with X-Api-Key, serves second open from disk cache, and blocks unknown IDs with 0 network calls', async () => {
    const dir = makeCacheDir()
    const sonarrKey = 'sonarr_secret_artwork_key_123'
    const radarrKey = 'radarr_secret_artwork_key_456'
    let seriesCalls = 0
    let poster250Calls = 0
    let fanart360Calls = 0
    let fanartFullCalls = 0
    let movieCalls = 0
    let radarrPosterCalls = 0

    const server = await startFakeServer((req, res) => {
      if (req.url === '/sonarr/api/v3/series') {
        seriesCalls++
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify([
            {
              id: 12,
              title: 'Frieren',
              path: '/tv/Frieren',
              images: [
                {
                  coverType: 'poster',
                  url: '/MediaCover/12/poster.jpg?lastWrite=1',
                  remoteUrl: 'https://artworks.thetvdb.com/posters/12.jpg'
                },
                {
                  coverType: 'fanart',
                  url: '/MediaCover/12/fanart.jpg',
                  remoteUrl: 'https://artworks.thetvdb.com/fanart/12.jpg'
                }
              ]
            },
            {
              id: 25,
              title: 'No Artwork Show',
              path: '/tv/NoArtwork'
            }
          ])
        )
        return
      }
      if (req.url === '/sonarr/api/v3/mediacover/12/poster-250.jpg') {
        poster250Calls++
        expect(req.headers['x-api-key']).toBe(sonarrKey)
        res.writeHead(200, { 'content-type': 'image/jpeg' })
        res.end(Buffer.from([0xff, 0xd8, 0xff, 0x01]))
        return
      }
      if (req.url === '/sonarr/api/v3/mediacover/12/fanart-360.jpg') {
        fanart360Calls++
        // Simulate missing resized fanart -> fallback to full fanart.jpg.
        res.writeHead(404)
        res.end()
        return
      }
      if (req.url === '/sonarr/api/v3/mediacover/12/fanart.jpg') {
        fanartFullCalls++
        expect(req.headers['x-api-key']).toBe(sonarrKey)
        res.writeHead(200, { 'content-type': 'image/png' })
        res.end(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
        return
      }
      if (req.url === '/radarr/api/v3/movie') {
        movieCalls++
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify([
            {
              id: 77,
              title: 'Akira',
              path: '/movies/Akira',
              images: [
                {
                  coverType: 'poster',
                  url: '/MediaCover/77/poster.jpg',
                  remoteUrl: 'https://image.tmdb.org/t/p/original/akira.jpg'
                }
              ]
            }
          ])
        )
        return
      }
      if (req.url === '/radarr/api/v3/mediacover/77/poster-250.jpg') {
        radarrPosterCalls++
        expect(req.headers['x-api-key']).toBe(radarrKey)
        res.writeHead(200, { 'content-type': 'image/webp' })
        res.end(Buffer.from('WEBP'))
        return
      }
      res.writeHead(404)
      res.end()
    })
    servers.push(server)

    let sonarrEnabled = true
    const sonarrCfg = (): IntegrationConfig => ({
      enabled: sonarrEnabled,
      url: `${server.url}/sonarr`,
      pathMappings: []
    })
    const radarrCfg = (): IntegrationConfig => ({
      enabled: true,
      url: `${server.url}/radarr`,
      pathMappings: []
    })
    const errorLog = vi.fn()
    let nowMs = 1_000_000
    const sonarr = new SonarrClient({
      getConfig: async () => sonarrCfg(),
      getApiKey: async () => sonarrKey,
      log: { error: errorLog },
      cacheTtlMs: 60_000,
      now: () => nowMs
    })
    const radarr = new RadarrClient({
      getConfig: async () => radarrCfg(),
      getApiKey: async () => radarrKey,
      log: { error: errorLog }
    })
    const cache = new ArtworkCache({ dir, maxBytes: 1024 * 1024 })
    const artwork = new ArrArtworkService({ cache, sonarr, radarr })

    // Before listSeries/listMovies is called, every ID is unknown -> null (404), 0 network calls.
    expect(await artwork.get('sonarr', 12, 'poster')).toBeNull()
    expect(await artwork.get('radarr', 77, 'poster')).toBeNull()
    expect(server.requests).toHaveLength(0)

    const series = await sonarr.listSeries()
    const movies = await radarr.listMovies()
    expect(
      series.map((s) => ({ id: s.id, posterUrl: s.posterUrl, backdropUrl: s.backdropUrl }))
    ).toEqual([
      {
        id: 12,
        posterUrl: 'bakasub-media://sonarr/12/poster',
        backdropUrl: 'bakasub-media://sonarr/12/fanart'
      },
      {
        id: 25,
        posterUrl: null,
        backdropUrl: null
      }
    ])
    expect(
      movies.map((m) => ({ id: m.id, posterUrl: m.posterUrl, backdropUrl: m.backdropUrl }))
    ).toEqual([
      {
        id: 77,
        posterUrl: 'bakasub-media://radarr/77/poster',
        backdropUrl: null
      }
    ])
    // Ensure external CDN URLs and API keys never appear in serialized DTOs.
    const serialized = JSON.stringify({ series, movies })
    expect(serialized).not.toContain('thetvdb.com')
    expect(serialized).not.toContain('image.tmdb.org')
    expect(serialized).not.toContain(sonarrKey)
    expect(serialized).not.toContain(radarrKey)

    const beforeUnknown = server.requests.length
    // Unknown ID, series without artwork, and movie without fanart -> null with 0 network calls.
    expect(await artwork.get('sonarr', 999, 'poster')).toBeNull()
    expect(await artwork.get('sonarr', 25, 'poster')).toBeNull()
    expect(await artwork.get('radarr', 77, 'fanart')).toBeNull()
    expect(server.requests).toHaveLength(beforeUnknown)

    // First open fetches poster-250.jpg and caches on disk.
    const firstPoster = await artwork.get('sonarr', 12, 'poster')
    expect(firstPoster).toMatchObject({ contentType: 'image/jpeg' })
    expect(existsSync(firstPoster!.path)).toBe(true)
    expect(poster250Calls).toBe(1)

    // Fanart tries fanart-360.jpg (404), falls back to fanart.jpg, and caches as .png.
    const firstFanart = await artwork.get('sonarr', 12, 'fanart')
    expect(firstFanart).toMatchObject({ contentType: 'image/png' })
    expect(fanart360Calls).toBe(1)
    expect(fanartFullCalls).toBe(1)

    // Radarr poster-250.jpg (webp).
    const radarrPoster = await artwork.get('radarr', 77, 'poster')
    expect(radarrPoster).toMatchObject({ contentType: 'image/webp' })
    expect(radarrPosterCalls).toBe(1)

    // Second open (even after memory TTL expires and listSeries refreshes) hits disk cache: 0 mediacover calls.
    nowMs += 120_000
    await sonarr.listSeries()
    expect(seriesCalls).toBe(2)
    expect(movieCalls).toBe(1)

    const secondPoster = await artwork.get('sonarr', 12, 'poster')
    const secondFanart = await artwork.get('sonarr', 12, 'fanart')
    const secondRadarr = await artwork.get('radarr', 77, 'poster')
    expect(secondPoster).toEqual(firstPoster)
    expect(secondFanart).toEqual(firstFanart)
    expect(secondRadarr).toEqual(radarrPoster)
    expect(poster250Calls).toBe(1)
    expect(fanart360Calls).toBe(1)
    expect(fanartFullCalls).toBe(1)
    expect(radarrPosterCalls).toBe(1)

    // Turning Sonarr off clears known IDs and returns null without hitting the network.
    const countBeforeDisable = server.requests.length
    sonarrEnabled = false
    expect(await artwork.get('sonarr', 12, 'poster')).toBeNull()
    expect(server.requests).toHaveLength(countBeforeDisable)
    expect(errorLog).not.toHaveBeenCalled()
  })

  it('rejects non-image/SVG upstream payloads without leaving files in cache or leaking keys in logs', async () => {
    const dir = makeCacheDir()
    const secret = 'sonarr_super_secret_do_not_log'
    const server = await startFakeServer((req, res) => {
      if (req.url === '/api/v3/series') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify([
            {
              id: 5,
              title: 'Show',
              path: '/tv/Show',
              images: [{ coverType: 'poster', url: '/MediaCover/5/poster.jpg' }]
            }
          ])
        )
        return
      }
      if (req.url === '/api/v3/mediacover/5/poster-250.jpg') {
        res.writeHead(200, { 'content-type': 'image/svg+xml' })
        res.end('<svg></svg>')
        return
      }
      res.writeHead(404)
      res.end()
    })
    servers.push(server)

    const errorLog = vi.fn()
    const sonarr = new SonarrClient({
      getConfig: async () => ({ enabled: true, url: server.url, pathMappings: [] }),
      getApiKey: async () => secret,
      log: { error: errorLog }
    })
    const radarr = new RadarrClient({
      getConfig: async () => ({ enabled: false, url: '', pathMappings: [] }),
      getApiKey: async () => null,
      log: { error: errorLog }
    })
    const artwork = new ArrArtworkService({
      cache: new ArtworkCache({ dir, maxBytes: 1024 }),
      sonarr,
      radarr
    })

    await sonarr.listSeries()
    await expect(artwork.get('sonarr', 5, 'poster')).rejects.toThrow()
    expect(readdirSync(dir)).toEqual([])
    expect(JSON.stringify(errorLog.mock.calls)).not.toContain(secret)
  })

  it('keeps Radarr artwork known after rescanMovie and after a single-movie getMovie refresh', async () => {
    const dir = makeCacheDir()
    const movie = (id: number, withPoster = true): Record<string, unknown> => ({
      id,
      title: `Movie ${id}`,
      path: `/movies/${id}`,
      images: withPoster ? [{ coverType: 'poster', url: `/MediaCover/${id}/poster.jpg` }] : []
    })
    let movie88HasPoster = true
    const server = await startFakeServer((req, res) => {
      if (req.url === '/api/v3/movie') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify([movie(77), movie(88)]))
        return
      }
      if (req.url === '/api/v3/movie/88') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(movie(88, movie88HasPoster)))
        return
      }
      if (req.url === '/api/v3/command' && req.method === 'POST') {
        res.writeHead(201, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ id: 1 }))
        return
      }
      const match = /^\/api\/v3\/mediacover\/(\d+)\/poster-250\.jpg$/.exec(req.url)
      if (match) {
        res.writeHead(200, { 'content-type': 'image/jpeg' })
        res.end(Buffer.from([0xff, 0xd8, 0xff, Number(match[1])]))
        return
      }
      res.writeHead(404)
      res.end()
    })
    servers.push(server)

    const config: IntegrationConfig = { enabled: true, url: server.url, pathMappings: [] }
    const radarr = new RadarrClient({
      getConfig: async () => config,
      getApiKey: async () => 'radarr_rescan_key'
    })
    const sonarr = new SonarrClient({
      getConfig: async () => ({ enabled: false, url: '', pathMappings: [] }),
      getApiKey: async () => null
    })
    const artwork = new ArrArtworkService({
      cache: new ArtworkCache({ dir, maxBytes: 1024 * 1024 }),
      sonarr,
      radarr
    })

    await radarr.listMovies()
    await radarr.rescanMovie(77)

    // Rescan must not forget artwork: both the rescanned movie and the others keep serving.
    expect(await artwork.get('radarr', 77, 'poster')).not.toBeNull()
    expect(await artwork.get('radarr', 88, 'poster')).not.toBeNull()
    expect(server.requests.filter((r) => r.url === '/api/v3/movie')).toHaveLength(1)

    // A single-movie refresh updates only that movie's artwork entry.
    movie88HasPoster = false
    await radarr.getMovie(88)
    expect(await artwork.get('radarr', 88, 'poster')).toBeNull()
    expect(await artwork.get('radarr', 77, 'poster')).not.toBeNull()
  })
})

describe('ArrArtworkService concurrency', () => {
  it('limits concurrent fetchArtwork calls to 4 per service', async () => {
    const dir = makeCacheDir()
    const cache = new ArtworkCache({ dir, maxBytes: 10_000_000 })
    let active = 0
    let peak = 0
    const make = (): {
      getKnownArtwork: (id: number) => Promise<{ urlHash: string; candidates: string[] }>
      fetchArtwork: () => Promise<{ body: Uint8Array; contentType: string }>
    } => ({
      getKnownArtwork: async () => ({ urlHash: 'h', candidates: ['poster.jpg'] }),
      fetchArtwork: async () => {
        active++
        peak = Math.max(peak, active)
        await new Promise((r) => setTimeout(r, 20))
        active--
        return { body: new Uint8Array(10), contentType: 'image/jpeg' }
      }
    })
    const artwork = new ArrArtworkService({ cache, sonarr: make(), radarr: make() })
    const out = await Promise.all(
      Array.from({ length: 12 }, (_, i) => artwork.get('sonarr', i + 1, 'poster'))
    )
    expect(out.every((r) => r !== null)).toBe(true)
    expect(peak).toBe(4)
  })
})
