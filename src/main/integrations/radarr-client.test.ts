import { readFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationConfig } from '../../shared/ipc-contract'
import { SecretsRepository } from '../database/repositories/secrets.repository'
import { SettingsRepository } from '../database/repositories/settings.repository'
import { openTestDatabase } from '../database/test-db'
import { SecretVault } from '../settings/secret-vault'
import { SettingsService } from '../settings/settings.service'
import { IntegrationsService } from './integrations.service'
import { RADARR_CACHE_TTL_MS, RADARR_TIMEOUT_MS, RadarrClient, RadarrError } from './radarr-client'

interface RecordedRequest {
  method: string
  url: string
  headers: Record<string, string | string[] | undefined>
  body: string
}

const radarrV5Fixture = JSON.parse(
  readFileSync(join(__dirname, '__fixtures__', 'radarr-v5.json'), 'utf8')
) as {
  systemStatus: Record<string, unknown>
  rootFolders: unknown[]
  movies: unknown[]
}

async function startFakeRadarr(
  handler: (req: RecordedRequest, res: ServerResponse) => void | Promise<void>
): Promise<{ url: string; requests: RecordedRequest[]; close: () => Promise<void> }> {
  const requests: RecordedRequest[] = []
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const recorded: RecordedRequest = {
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8')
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

const activeServers: Array<{ close: () => Promise<void> }> = []
const activeDbs: Array<{ close: () => void }> = []

afterEach(async () => {
  while (activeServers.length > 0) {
    await activeServers.pop()!.close()
  }
  while (activeDbs.length > 0) {
    activeDbs.pop()!.close()
  }
})

function makeClient(opts: {
  config: Partial<IntegrationConfig> | (() => IntegrationConfig)
  apiKey: string | null
  timeoutMs?: number
  cacheTtlMs?: number
  now?: () => number
}): { client: RadarrClient; errorLog: ReturnType<typeof vi.fn> } {
  const errorLog = vi.fn()
  const getConfig = async (): Promise<IntegrationConfig> => {
    const partial = typeof opts.config === 'function' ? opts.config() : opts.config
    return {
      enabled: true,
      url: '',
      pathMappings: [],
      ...partial
    }
  }
  const client = new RadarrClient({
    getConfig,
    getApiKey: async () => opts.apiKey,
    log: { error: errorLog },
    timeoutMs: opts.timeoutMs,
    cacheTtlMs: opts.cacheTtlMs,
    now: opts.now
  })
  return { client, errorLog }
}

describe('RadarrClient', () => {
  it('defaults to a 10 s per-call timeout and 5 min in-memory cache TTL', () => {
    expect(RADARR_TIMEOUT_MS).toBe(10_000)
    expect(RADARR_CACHE_TTL_MS).toBe(300_000)
  })

  it('parses anonymized real Radarr v5 fixtures into lean DTOs with service -> BakaSub path mapping', async () => {
    const server = await startFakeRadarr((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      if (req.url === '/api/v3/system/status' && req.method === 'GET') {
        res.end(JSON.stringify(radarrV5Fixture.systemStatus))
        return
      }
      if (req.url === '/api/v3/rootfolder' && req.method === 'GET') {
        res.end(JSON.stringify(radarrV5Fixture.rootFolders))
        return
      }
      if (req.url === '/api/v3/movie' && req.method === 'GET') {
        res.end(JSON.stringify(radarrV5Fixture.movies))
        return
      }
      if (req.url === '/api/v3/command' && req.method === 'POST') {
        res.end(JSON.stringify({ id: 902, name: 'RescanMovie' }))
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    const apiKey = 'radarr_test_key_001122'
    const { client, errorLog } = makeClient({
      config: {
        url: server.url,
        pathMappings: [{ from: '/media/movies', to: '/mnt/nas/movies' }]
      },
      apiKey
    })

    expect(await client.testConnection()).toEqual({
      appName: 'Radarr',
      version: '5.14.0.9383'
    })

    expect(await client.listRootFolders()).toEqual([
      { id: 1, path: '/media/movies', accessible: true, freeSpace: 245000000000 }
    ])

    expect(await client.listMovies()).toEqual([
      {
        id: 77,
        title: 'Akira',
        year: 1988,
        tmdbId: 149,
        imdbId: 'tt0094625',
        hasFile: true,
        path: '/mnt/nas/movies/Akira (1988)',
        filePath: '/mnt/nas/movies/Akira (1988)/Akira (1988) Bluray-1080p.mkv',
        embeddedSubtitles: ['en', 'pt'],
        audioLanguage: 'ja',
        overview: 'A secret military project endangers Neo-Tokyo in 2019.',
        added: '2024-05-02T20:15:00Z',
        tags: [],
        posterUrl: 'bakasub-media://radarr/77/poster',
        backdropUrl: null
      },
      {
        id: 88,
        title: 'Spirited Away',
        year: 2001,
        tmdbId: 129,
        imdbId: 'tt0245429',
        hasFile: true,
        path: '/mnt/nas/movies/Spirited Away (2001)',
        filePath: '/mnt/nas/movies/Spirited Away (2001)/Spirited.Away.2001.mkv',
        embeddedSubtitles: ['en', 'fr'],
        audioLanguage: 'en',
        overview: null,
        added: '2024-06-15T12:00:00Z',
        tags: [],
        posterUrl: null,
        backdropUrl: null
      },
      {
        id: 99,
        title: 'Upcoming Film',
        year: 2026,
        tmdbId: 999999,
        imdbId: null,
        hasFile: false,
        path: '/mnt/nas/movies/Upcoming Film (2026)',
        filePath: null,
        embeddedSubtitles: [],
        audioLanguage: 'ja',
        overview: null,
        added: '2026-01-01T00:00:00Z',
        tags: [],
        posterUrl: null,
        backdropUrl: null
      }
    ])

    await client.rescanMovie(77)

    expect(server.requests).toHaveLength(4)
    for (const req of server.requests) {
      expect(req.headers['x-api-key']).toBe(apiKey)
      expect(req.headers.authorization).toBeUndefined()
    }
    expect(JSON.parse(server.requests[3].body)).toEqual({
      name: 'RescanMovie',
      movieId: 77
    })
    expect(errorLog).not.toHaveBeenCalled()
  })

  it('rejects Radarr versions without API v3 with UNSUPPORTED_VERSION', async () => {
    let mode: 'v02-direct' | 'v02-legacy-404' = 'v02-direct'
    const server = await startFakeRadarr((req, res) => {
      if (mode === 'v02-direct' && req.url === '/api/v3/system/status') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ appName: 'Radarr', version: '0.2.0.1504' }))
        return
      }
      if (mode === 'v02-legacy-404' && req.url === '/api/system/status') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ version: '0.2.0.1504' }))
        return
      }
      res.writeHead(404)
      res.end('Not Found')
    })
    activeServers.push(server)

    const { client } = makeClient({ config: { url: server.url }, apiKey: 'radarr_key_12345' })

    await expect(client.testConnection()).rejects.toMatchObject({
      name: 'RadarrError',
      code: 'UNSUPPORTED_VERSION',
      message: expect.stringContaining('0.2.0.1504')
    })

    mode = 'v02-legacy-404'
    await expect(client.testConnection()).rejects.toMatchObject({
      name: 'RadarrError',
      code: 'UNSUPPORTED_VERSION',
      message: expect.stringContaining('API v3')
    })
  })

  it('maps 401/403 to UNAUTHORIZED, timeouts to TIMEOUT, and connection errors to UNREACHABLE', async () => {
    let mode: '401' | '403' | '502' | 'hang' = '401'
    let timer: ReturnType<typeof setTimeout> | undefined
    const server = await startFakeRadarr((_req, res) => {
      if (mode === 'hang') {
        timer = setTimeout(() => {
          if (!res.writableEnded) {
            res.writeHead(200)
            res.end('{}')
          }
        }, 300)
        return
      }
      res.writeHead(Number(mode))
      res.end('err')
    })
    activeServers.push({
      close: async () => {
        if (timer) clearTimeout(timer)
        await server.close()
      }
    })

    const { client } = makeClient({
      config: { url: server.url },
      apiKey: 'radarr_bad_key',
      timeoutMs: 40
    })

    await expect(client.testConnection()).rejects.toMatchObject({
      name: 'RadarrError',
      code: 'UNAUTHORIZED',
      status: 401
    })

    mode = '403'
    await expect(client.listMovies()).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      status: 403
    })

    mode = '502'
    await expect(client.rescanMovie(77)).rejects.toMatchObject({
      code: 'HTTP_502',
      status: 502
    })

    mode = 'hang'
    await expect(client.testConnection()).rejects.toMatchObject({
      name: 'RadarrError',
      code: 'TIMEOUT'
    })
  })

  it('never leaks the API key in logs or error messages', async () => {
    const secret = 'radarr_super_secret_token_do_not_leak'
    const server = await startFakeRadarr((_req, res) => {
      res.writeHead(401)
      res.end(`rejected ${secret}`)
    })
    activeServers.push(server)

    const { client, errorLog } = makeClient({ config: { url: server.url }, apiKey: secret })
    const failures: unknown[] = []
    await client.testConnection().catch((e) => failures.push(e))

    const leakyLog = vi.fn()
    const leakyClient = new RadarrClient({
      getConfig: async () => ({ enabled: true, url: server.url, pathMappings: [] }),
      getApiKey: async () => secret,
      fetch: vi.fn(async () => {
        throw new Error(`network failure X-Api-Key: ${secret}`)
      }) as unknown as typeof fetch,
      log: { error: leakyLog }
    })
    await leakyClient.listMovies().catch((e) => failures.push(e))

    const serializedErrors = failures
      .map((e) => (e instanceof Error ? `${e.name}:${e.message}` : String(e)))
      .join('\n')
    const serializedLogs = JSON.stringify([errorLog.mock.calls, leakyLog.mock.calls])
    expect(serializedErrors).not.toContain(secret)
    expect(serializedLogs).not.toContain(secret)
  })

  it('makes zero network calls when disabled or unconfigured', async () => {
    const server = await startFakeRadarr((_req, res) => {
      res.writeHead(200)
      res.end('{}')
    })
    activeServers.push(server)

    const disabled = makeClient({
      config: { enabled: false, url: server.url },
      apiKey: 'radarr_disabled_key'
    })
    await expect(disabled.client.testConnection()).rejects.toBeInstanceOf(RadarrError)
    await expect(disabled.client.testConnection()).rejects.toMatchObject({ code: 'DISABLED' })
    await expect(disabled.client.listRootFolders()).rejects.toMatchObject({ code: 'DISABLED' })
    await expect(disabled.client.listMovies()).rejects.toMatchObject({ code: 'DISABLED' })
    await expect(disabled.client.rescanMovie(77)).rejects.toMatchObject({ code: 'DISABLED' })
    expect(server.requests).toHaveLength(0)

    const noKey = makeClient({ config: { enabled: true, url: server.url }, apiKey: null })
    await expect(noKey.client.testConnection()).rejects.toMatchObject({ code: 'UNCONFIGURED' })
    await expect(noKey.client.listMovies()).rejects.toMatchObject({ code: 'UNCONFIGURED' })
    expect(server.requests).toHaveLength(0)
  })

  it('caches movies in memory with TTL and invalidates on config change or rescanMovie', async () => {
    let nowMs = 1_000_000
    let versionTag = 1
    const server = await startFakeRadarr((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      if (req.url === '/api/v3/movie' && req.method === 'GET') {
        res.end(
          JSON.stringify([
            {
              id: 77,
              title: `Akira v${versionTag}`,
              year: 1988,
              path: '/media/movies/Akira (1988)',
              hasFile: true,
              movieFile: {
                id: 301,
                path: `/media/movies/Akira (1988)/Akira.v${versionTag}.mkv`,
                mediaInfo: { subtitles: 'eng', audioLanguages: 'jpn' }
              }
            }
          ])
        )
        return
      }
      if (req.url === '/api/v3/command' && req.method === 'POST') {
        res.end(JSON.stringify({ id: 2 }))
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    let currentConfig: IntegrationConfig = {
      enabled: true,
      url: server.url,
      pathMappings: [{ from: '/media/movies', to: '/mnt/a' }]
    }
    const { client } = makeClient({
      config: () => currentConfig,
      apiKey: 'radarr_cache_key',
      cacheTtlMs: 180_000,
      now: () => nowMs
    })

    expect((await client.listMovies())[0].filePath).toBe('/mnt/a/Akira (1988)/Akira.v1.mkv')
    expect(server.requests).toHaveLength(1)

    // Within TTL: served from cache.
    versionTag = 2
    nowMs += 60_000
    expect((await client.listMovies())[0].filePath).toBe('/mnt/a/Akira (1988)/Akira.v1.mkv')
    expect(server.requests).toHaveLength(1)

    // rescanMovie invalidates cache.
    await client.rescanMovie(77)
    expect((await client.listMovies())[0].filePath).toBe('/mnt/a/Akira (1988)/Akira.v2.mkv')
    expect(server.requests).toHaveLength(3)

    // Config pathMappings change automatically invalidates cache.
    currentConfig = {
      enabled: true,
      url: server.url,
      pathMappings: [{ from: '/media/movies', to: '/mnt/b' }]
    }
    expect((await client.listMovies())[0].filePath).toBe('/mnt/b/Akira (1988)/Akira.v2.mkv')
    expect(server.requests).toHaveLength(4)

    // TTL expiration refreshes cache.
    versionTag = 3
    nowMs += 180_000
    expect((await client.listMovies())[0].filePath).toBe('/mnt/b/Akira (1988)/Akira.v3.mkv')
    expect(server.requests).toHaveLength(5)
  })

  it('getMovie fetches one movie, patches only its cached entry and keeps the list TTL', async () => {
    let nowMs = 1_000_000
    let akiraVersion = 1
    let akiraGone = false
    const rawMovie = (id: number, title: string, file: string): Record<string, unknown> => ({
      id,
      title,
      year: 2000,
      path: `/media/movies/${title}`,
      hasFile: true,
      movieFile: { id: id * 10, path: `/media/movies/${title}/${file}` }
    })
    const server = await startFakeRadarr((req, res) => {
      if (req.url === '/api/v3/movie' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify([rawMovie(77, 'Akira', 'a.v1.mkv'), rawMovie(88, 'Spirited', 's.mkv')])
        )
        return
      }
      if (req.url === '/api/v3/movie/77' && req.method === 'GET' && !akiraGone) {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(rawMovie(77, 'Akira', `a.v${akiraVersion}.mkv`)))
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    const { client } = makeClient({
      config: { url: server.url, pathMappings: [{ from: '/media/movies', to: '/mnt' }] },
      apiKey: 'radarr_single_key',
      cacheTtlMs: 180_000,
      now: () => nowMs
    })

    await client.listMovies()
    akiraVersion = 2
    nowMs += 60_000
    const fresh = await client.getMovie(77)
    expect(fresh?.filePath).toBe('/mnt/Akira/a.v2.mkv')

    // Cached list now carries the refreshed movie, the other one untouched, no full refetch.
    const cached = await client.listMovies()
    expect(cached.map((m) => [m.id, m.filePath])).toEqual([
      [77, '/mnt/Akira/a.v2.mkv'],
      [88, '/mnt/Spirited/s.mkv']
    ])
    expect(server.requests.map((r) => r.url)).toEqual(['/api/v3/movie', '/api/v3/movie/77'])

    // The patch kept the original expiry: 180 s after the first fetch the list is refetched.
    nowMs += 120_000
    await client.listMovies()
    expect(server.requests.filter((r) => r.url === '/api/v3/movie')).toHaveLength(2)

    // A movie removed from Radarr resolves to null and leaves the cached list.
    akiraGone = true
    expect(await client.getMovie(77)).toBeNull()
    expect((await client.listMovies()).map((m) => m.id)).toEqual([88])

    await expect(client.getMovie(0)).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })

  it('reads the API key from IntegrationsService + SecretVault', async () => {
    const server = await startFakeRadarr((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ appName: 'Radarr', version: '5.14.0.9383' }))
    })
    activeServers.push(server)

    const db = await openTestDatabase()
    activeDbs.push(db)
    const settings = new SettingsService(new SettingsRepository(db.db))
    const vault = await SecretVault.open(new SecretsRepository(db.db), null)
    const integrations = new IntegrationsService(settings, vault)
    await integrations.set({
      id: 'radarr',
      enabled: true,
      url: server.url,
      apiKey: 'radarr_vault_secret_abcdef'
    })

    const client = new RadarrClient({
      getConfig: () => integrations.getConfig('radarr'),
      getApiKey: () => integrations.getApiKey('radarr')
    })

    expect(await client.testConnection()).toEqual({ appName: 'Radarr', version: '5.14.0.9383' })
    expect(server.requests[0].headers['x-api-key']).toBe('radarr_vault_secret_abcdef')
  })

  it('lists tags sorted alphabetically and rejects malformed payloads', async () => {
    let payload: unknown = [
      { id: 4, label: 'kids' },
      { id: 2, label: 'anime' }
    ]
    const server = await startFakeRadarr((req, res) => {
      if (req.url === '/api/v3/tag') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(payload))
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    const { client } = makeClient({ config: { url: server.url }, apiKey: 'radarr_tags_key' })
    expect(await client.listTags()).toEqual([
      { id: 2, label: 'anime' },
      { id: 4, label: 'kids' }
    ])

    payload = { invalid: true }
    await expect(client.listTags()).rejects.toMatchObject({ code: 'UNREACHABLE' })
  })
})
