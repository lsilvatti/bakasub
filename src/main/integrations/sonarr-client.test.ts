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
import { SONARR_CACHE_TTL_MS, SONARR_TIMEOUT_MS, SonarrClient, SonarrError } from './sonarr-client'

interface RecordedRequest {
  method: string
  url: string
  headers: Record<string, string | string[] | undefined>
  body: string
}

const sonarrV4Fixture = JSON.parse(
  readFileSync(join(__dirname, '__fixtures__', 'sonarr-v4.json'), 'utf8')
) as {
  systemStatus: Record<string, unknown>
  rootFolders: unknown[]
  series: unknown[]
  episodes: unknown[]
  episodeFiles: unknown[]
}

async function startFakeSonarr(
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
}): { client: SonarrClient; errorLog: ReturnType<typeof vi.fn> } {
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
  const client = new SonarrClient({
    getConfig,
    getApiKey: async () => opts.apiKey,
    log: { error: errorLog },
    timeoutMs: opts.timeoutMs,
    cacheTtlMs: opts.cacheTtlMs,
    now: opts.now
  })
  return { client, errorLog }
}

describe('SonarrClient', () => {
  it('defaults to a 10 s per-call timeout and 5 min in-memory cache TTL', () => {
    expect(SONARR_TIMEOUT_MS).toBe(10_000)
    expect(SONARR_CACHE_TTL_MS).toBe(300_000)
  })

  it('parses anonymized real Sonarr v4 fixtures into lean DTOs with service -> BakaSub path mapping', async () => {
    const server = await startFakeSonarr((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      if (req.url === '/api/v3/system/status' && req.method === 'GET') {
        res.end(JSON.stringify(sonarrV4Fixture.systemStatus))
        return
      }
      if (req.url === '/api/v3/rootfolder' && req.method === 'GET') {
        res.end(JSON.stringify(sonarrV4Fixture.rootFolders))
        return
      }
      if (req.url === '/api/v3/series' && req.method === 'GET') {
        res.end(JSON.stringify(sonarrV4Fixture.series))
        return
      }
      if (req.url === '/api/v3/episode?seriesId=12' && req.method === 'GET') {
        res.end(JSON.stringify(sonarrV4Fixture.episodes))
        return
      }
      if (req.url === '/api/v3/episodefile?seriesId=12' && req.method === 'GET') {
        res.end(JSON.stringify(sonarrV4Fixture.episodeFiles))
        return
      }
      if (req.url === '/api/v3/command' && req.method === 'POST') {
        res.end(JSON.stringify({ id: 901, name: 'RescanSeries' }))
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    const apiKey = 'sonarr_test_key_001122'
    const { client, errorLog } = makeClient({
      config: {
        url: server.url,
        pathMappings: [{ from: '/media/anime', to: '/mnt/nas/anime' }]
      },
      apiKey
    })

    expect(await client.testConnection()).toEqual({
      appName: 'Sonarr',
      version: '4.0.9.2244'
    })

    expect(await client.listRootFolders()).toEqual([
      { id: 1, path: '/media/anime', accessible: true, freeSpace: 154238521344 },
      { id: 2, path: '/media/tv', accessible: true, freeSpace: 98765432100 }
    ])

    expect(await client.listSeries()).toEqual([
      {
        id: 12,
        title: "Frieren: Beyond Journey's End",
        year: 2023,
        tmdbId: 209867,
        tvdbId: 424536,
        imdbId: 'tt22248376',
        path: "/mnt/nas/anime/Frieren Beyond Journey's End (2023)",
        audioLanguage: 'ja',
        status: 'continuing',
        overview: 'An elf mage embarks on a journey to understand humanity.',
        added: '2024-02-10T18:30:00Z',
        tags: [],
        posterUrl: 'bakasub-media://sonarr/12/poster',
        backdropUrl: null
      },
      {
        id: 25,
        title: 'Sample Drama Series',
        year: 2019,
        tmdbId: null,
        tvdbId: 998877,
        imdbId: null,
        path: '/media/tv/Sample Drama Series (2019)',
        audioLanguage: 'en',
        status: 'ended',
        overview: 'Anonymized series without TMDB mapping in Sonarr.',
        added: '2023-06-01T10:00:00Z',
        tags: [],
        posterUrl: null,
        backdropUrl: null
      }
    ])

    expect(await client.listEpisodes(12)).toEqual([
      {
        id: 501,
        seriesId: 12,
        episodeFileId: 101,
        seasonNumber: 1,
        episodeNumber: 1,
        title: "The Journey's End",
        hasFile: true,
        airDate: '2023-09-29',
        overview: 'After a ten-year quest, the party disbands.'
      },
      {
        id: 502,
        seriesId: 12,
        episodeFileId: null,
        seasonNumber: 1,
        episodeNumber: 2,
        title: "It Didn't Have to Be Magic...",
        hasFile: false,
        airDate: '2023-09-29',
        overview: null
      }
    ])

    expect(await client.listEpisodeFiles(12)).toEqual([
      {
        id: 101,
        seriesId: 12,
        seasonNumber: 1,
        path: "/mnt/nas/anime/Frieren Beyond Journey's End (2023)/Season 01/Frieren - S01E01 - The Journey's End.mkv",
        embeddedSubtitles: ['en', 'pt', 'es'],
        audioLanguage: 'ja'
      },
      {
        id: 102,
        seriesId: 12,
        seasonNumber: 1,
        path: "/mnt/nas/anime/Frieren Beyond Journey's End (2023)/Season 01/Frieren - S01E03.mkv",
        embeddedSubtitles: ['en', 'pt-BR'],
        audioLanguage: 'ja'
      }
    ])

    await client.rescanSeries(12)

    expect(server.requests).toHaveLength(6)
    for (const req of server.requests) {
      expect(req.headers['x-api-key']).toBe(apiKey)
      expect(req.headers.authorization).toBeUndefined()
    }
    expect(JSON.parse(server.requests[5].body)).toEqual({
      name: 'RescanSeries',
      seriesId: 12
    })
    expect(errorLog).not.toHaveBeenCalled()
  })

  it('preserves reverse-proxied base subpath and supports draft test overrides', async () => {
    const server = await startFakeSonarr((req, res) => {
      if (req.url === '/sonarr/api/v3/system/status') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ appName: 'Sonarr', version: '4.0.10.2544' }))
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    const { client } = makeClient({ config: { enabled: true, url: '' }, apiKey: null })
    const draftKey = 'sonarr_draft_key_9988'
    expect(await client.testConnection({ url: `${server.url}/sonarr`, apiKey: draftKey })).toEqual({
      appName: 'Sonarr',
      version: '4.0.10.2544'
    })
    expect(server.requests).toHaveLength(1)
    expect(server.requests[0].headers['x-api-key']).toBe(draftKey)
  })

  it('rejects versions without API v3 with UNSUPPORTED_VERSION (direct status and v2 404 fallback)', async () => {
    let mode: 'v2-direct' | 'v2-legacy-404' | 'plain-404' = 'v2-direct'
    const server = await startFakeSonarr((req, res) => {
      if (mode === 'v2-direct' && req.url === '/api/v3/system/status') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ appName: 'Sonarr', version: '2.0.0.5344' }))
        return
      }
      if (mode === 'v2-legacy-404' && req.url === '/api/system/status') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ version: '2.0.0.5344' }))
        return
      }
      res.writeHead(404)
      res.end('Not Found')
    })
    activeServers.push(server)

    const { client } = makeClient({ config: { url: server.url }, apiKey: 'sonarr_key_12345' })

    await expect(client.testConnection()).rejects.toMatchObject({
      name: 'SonarrError',
      code: 'UNSUPPORTED_VERSION',
      message: expect.stringContaining('2.0.0.5344')
    })

    mode = 'v2-legacy-404'
    await expect(client.testConnection()).rejects.toMatchObject({
      name: 'SonarrError',
      code: 'UNSUPPORTED_VERSION',
      message: expect.stringContaining('API v3')
    })

    mode = 'plain-404'
    await expect(client.testConnection()).rejects.toMatchObject({
      name: 'SonarrError',
      code: 'HTTP_404',
      status: 404
    })
  })

  it('maps 401/403 to UNAUTHORIZED and other non-2xx statuses to HTTP_<status>', async () => {
    let status = 401
    const server = await startFakeSonarr((_req, res) => {
      res.writeHead(status)
      res.end('nope')
    })
    activeServers.push(server)

    const { client } = makeClient({ config: { url: server.url }, apiKey: 'sonarr_bad_key' })

    await expect(client.testConnection()).rejects.toMatchObject({
      name: 'SonarrError',
      code: 'UNAUTHORIZED',
      status: 401
    })

    status = 403
    await expect(client.listSeries()).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      status: 403
    })

    status = 502
    await expect(client.listEpisodes(12)).rejects.toMatchObject({
      code: 'HTTP_502',
      status: 502
    })

    status = 500
    await expect(client.rescanSeries(12)).rejects.toMatchObject({
      code: 'HTTP_500',
      status: 500
    })
  })

  it('throws TIMEOUT when the server does not respond before the deadline', async () => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const server = await startFakeSonarr((_req, res) => {
      timer = setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200)
          res.end('{}')
        }
      }, 300)
    })
    activeServers.push({
      close: async () => {
        if (timer) clearTimeout(timer)
        await server.close()
      }
    })

    const { client } = makeClient({
      config: { url: server.url },
      apiKey: 'sonarr_timeout_key',
      timeoutMs: 40
    })

    await expect(client.testConnection()).rejects.toMatchObject({
      name: 'SonarrError',
      code: 'TIMEOUT'
    })
  })

  it('throws UNREACHABLE when connection is refused', async () => {
    const server = await startFakeSonarr((_req, res) => {
      res.end()
    })
    const closedUrl = server.url
    await server.close()

    const { client } = makeClient({ config: { url: closedUrl }, apiKey: 'sonarr_refused_key' })
    await expect(client.testConnection()).rejects.toMatchObject({
      name: 'SonarrError',
      code: 'UNREACHABLE'
    })
  })

  it('never leaks the API key in logs or error messages', async () => {
    const secret = 'sonarr_super_secret_token_do_not_leak'
    const server = await startFakeSonarr((req, res) => {
      if (req.url === '/api/v3/system/status') {
        res.writeHead(401)
        res.end(`rejected ${secret}`)
        return
      }
      res.writeHead(500)
      res.end(`failed for ${secret}`)
    })
    activeServers.push(server)

    const { client, errorLog } = makeClient({ config: { url: server.url }, apiKey: secret })
    const failures: unknown[] = []
    await client.testConnection().catch((e) => failures.push(e))
    await client.listSeries().catch((e) => failures.push(e))

    const leakyLog = vi.fn()
    const leakyClient = new SonarrClient({
      getConfig: async () => ({ enabled: true, url: server.url, pathMappings: [] }),
      getApiKey: async () => secret,
      fetch: vi.fn(async () => {
        throw new Error(`network failure X-Api-Key: ${secret}`)
      }) as unknown as typeof fetch,
      log: { error: leakyLog }
    })
    await leakyClient.testConnection().catch((e) => failures.push(e))

    const serializedErrors = failures
      .map((e) => (e instanceof Error ? `${e.name}:${e.message}` : String(e)))
      .join('\n')
    const serializedLogs = JSON.stringify([errorLog.mock.calls, leakyLog.mock.calls])
    expect(serializedErrors).not.toContain(secret)
    expect(serializedLogs).not.toContain(secret)
  })

  it('makes zero network calls when disabled or unconfigured', async () => {
    const server = await startFakeSonarr((_req, res) => {
      res.writeHead(200)
      res.end('{}')
    })
    activeServers.push(server)

    const disabled = makeClient({
      config: { enabled: false, url: server.url },
      apiKey: 'sonarr_disabled_key'
    })
    await expect(disabled.client.testConnection()).rejects.toBeInstanceOf(SonarrError)
    await expect(disabled.client.testConnection()).rejects.toMatchObject({ code: 'DISABLED' })
    await expect(disabled.client.listRootFolders()).rejects.toMatchObject({ code: 'DISABLED' })
    await expect(disabled.client.listSeries()).rejects.toMatchObject({ code: 'DISABLED' })
    await expect(disabled.client.listEpisodes(12)).rejects.toMatchObject({ code: 'DISABLED' })
    await expect(disabled.client.listEpisodeFiles(12)).rejects.toMatchObject({ code: 'DISABLED' })
    await expect(disabled.client.rescanSeries(12)).rejects.toMatchObject({ code: 'DISABLED' })
    expect(server.requests).toHaveLength(0)

    const noKey = makeClient({ config: { enabled: true, url: server.url }, apiKey: null })
    await expect(noKey.client.testConnection()).rejects.toMatchObject({ code: 'UNCONFIGURED' })
    await expect(noKey.client.listSeries()).rejects.toMatchObject({ code: 'UNCONFIGURED' })
    expect(server.requests).toHaveLength(0)
  })

  it('caches in memory with TTL and invalidates on config change or rescanSeries', async () => {
    let nowMs = 1_000_000
    let versionTag = 1
    const server = await startFakeSonarr((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      if (req.url === '/api/v3/series' && req.method === 'GET') {
        res.end(
          JSON.stringify([
            { id: 12, title: `Show v${versionTag}`, year: 2023, path: '/media/anime/Show' }
          ])
        )
        return
      }
      if (req.url === '/api/v3/episode?seriesId=12' && req.method === 'GET') {
        res.end(
          JSON.stringify([
            {
              id: 501,
              seriesId: 12,
              episodeFileId: 101,
              seasonNumber: 1,
              episodeNumber: 1,
              title: `Ep v${versionTag}`,
              hasFile: true
            }
          ])
        )
        return
      }
      if (req.url === '/api/v3/episodefile?seriesId=12' && req.method === 'GET') {
        res.end(
          JSON.stringify([
            {
              id: 101,
              seriesId: 12,
              seasonNumber: 1,
              path: `/media/anime/Show/ep-v${versionTag}.mkv`,
              mediaInfo: { subtitles: 'eng', audioLanguages: 'jpn' }
            }
          ])
        )
        return
      }
      if (req.url === '/api/v3/episodefile?seriesId=99' && req.method === 'GET') {
        res.end(
          JSON.stringify([
            {
              id: 901,
              seriesId: 99,
              seasonNumber: 1,
              path: '/media/anime/Other/ep1.mkv',
              mediaInfo: { subtitles: 'eng', audioLanguages: 'jpn' }
            }
          ])
        )
        return
      }
      if (req.url === '/api/v3/command' && req.method === 'POST') {
        res.end(JSON.stringify({ id: 1 }))
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    let currentConfig: IntegrationConfig = {
      enabled: true,
      url: server.url,
      pathMappings: [{ from: '/media/anime', to: '/mnt/a' }]
    }
    const { client } = makeClient({
      config: () => currentConfig,
      apiKey: 'sonarr_cache_key',
      cacheTtlMs: 180_000,
      now: () => nowMs
    })

    // First reads hit the server; second reads within TTL use cache.
    expect((await client.listSeries())[0].title).toBe('Show v1')
    expect((await client.listEpisodes(12))[0].title).toBe('Ep v1')
    expect((await client.listEpisodeFiles(12))[0].path).toBe('/mnt/a/Show/ep-v1.mkv')
    expect((await client.listEpisodeFiles(99))[0].path).toBe('/mnt/a/Other/ep1.mkv')
    expect(server.requests).toHaveLength(4)

    versionTag = 2
    nowMs += 60_000
    expect((await client.listSeries())[0].title).toBe('Show v1')
    expect((await client.listEpisodes(12))[0].title).toBe('Ep v1')
    expect((await client.listEpisodeFiles(12))[0].path).toBe('/mnt/a/Show/ep-v1.mkv')
    expect(server.requests).toHaveLength(4)

    // rescanSeries(12) invalidates series 12 episodes & episodeFiles, keeping series 99 cached.
    await client.rescanSeries(12)
    expect(server.requests).toHaveLength(5)
    expect((await client.listEpisodes(12))[0].title).toBe('Ep v2')
    expect((await client.listEpisodeFiles(12))[0].path).toBe('/mnt/a/Show/ep-v2.mkv')
    expect((await client.listEpisodeFiles(99))[0].path).toBe('/mnt/a/Other/ep1.mkv')
    expect(server.requests).toHaveLength(7)

    // Config pathMappings change automatically invalidates cache.
    currentConfig = {
      enabled: true,
      url: server.url,
      pathMappings: [{ from: '/media/anime', to: '/mnt/b' }]
    }
    expect((await client.listSeries())[0].title).toBe('Show v2')
    expect((await client.listEpisodeFiles(12))[0].path).toBe('/mnt/b/Show/ep-v2.mkv')
    expect(server.requests).toHaveLength(9)

    // TTL expiration invalidates cache.
    versionTag = 3
    nowMs += 180_000
    expect((await client.listSeries())[0].title).toBe('Show v3')
    expect(server.requests).toHaveLength(10)

    // Explicit invalidate() clears cache.
    versionTag = 4
    client.invalidate()
    expect((await client.listSeries())[0].title).toBe('Show v4')
    expect(server.requests).toHaveLength(11)
  })

  it('reads the API key from IntegrationsService + SecretVault', async () => {
    const server = await startFakeSonarr((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ appName: 'Sonarr', version: '4.0.9.2244' }))
    })
    activeServers.push(server)

    const db = await openTestDatabase()
    activeDbs.push(db)
    const settings = new SettingsService(new SettingsRepository(db.db))
    const vault = await SecretVault.open(new SecretsRepository(db.db), null)
    const integrations = new IntegrationsService(settings, vault)
    await integrations.set({
      id: 'sonarr',
      enabled: true,
      url: server.url,
      apiKey: 'sonarr_vault_secret_abcdef'
    })

    const client = new SonarrClient({
      getConfig: () => integrations.getConfig('sonarr'),
      getApiKey: () => integrations.getApiKey('sonarr')
    })

    expect(await client.testConnection()).toEqual({ appName: 'Sonarr', version: '4.0.9.2244' })
    expect(server.requests[0].headers['x-api-key']).toBe('sonarr_vault_secret_abcdef')
  })

  it('lists tags sorted alphabetically and supports draft overrides', async () => {
    const server = await startFakeSonarr((req, res) => {
      if (req.url === '/api/v3/tag') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify([
            { id: 3, label: 'zeta' },
            { id: 1, label: 'anime' },
            { id: 2, label: '  ' },
            { id: 0, label: 'invalid-id' }
          ])
        )
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    const { client } = makeClient({ config: { url: '' }, apiKey: null })
    expect(await client.listTags({ url: server.url, apiKey: 'sonarr_draft_tags_key' })).toEqual([
      { id: 1, label: 'anime' },
      { id: 3, label: 'zeta' }
    ])
    expect(server.requests[0].headers['x-api-key']).toBe('sonarr_draft_tags_key')
  })
})
