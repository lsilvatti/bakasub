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
import { BAZARR_TIMEOUT_MS, BazarrClient, BazarrError } from './bazarr-client'
import { IntegrationsService } from './integrations.service'

const fixtures = JSON.parse(
  readFileSync(join(__dirname, '__fixtures__', 'bazarr-v1.6.json'), 'utf8')
) as {
  settingsWithMappings: unknown
  settingsWithoutMappings: unknown
  settingsBeforeMappings: unknown
  profiles: unknown
  series: unknown
  movies: unknown
}

interface RecordedRequest {
  method: string
  url: string
  headers: Record<string, string | string[] | undefined>
  body: string
}

async function startFakeBazarr(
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
  config: Partial<IntegrationConfig>
  apiKey: string | null
  timeoutMs?: number
}): { client: BazarrClient; errorLog: ReturnType<typeof vi.fn> } {
  const errorLog = vi.fn()
  const config: IntegrationConfig = {
    enabled: true,
    url: '',
    pathMappings: [],
    ...opts.config
  }
  const client = new BazarrClient({
    getConfig: async () => config,
    getApiKey: async () => opts.apiKey,
    log: { error: errorLog },
    timeoutMs: opts.timeoutMs
  })
  return { client, errorLog }
}

describe('BazarrClient', () => {
  it('defaults to a 10 s per-call timeout', () => {
    expect(BAZARR_TIMEOUT_MS).toBe(10_000)
  })

  it('never contains search-missing or search-wanted actions anywhere in integration production code', () => {
    const files = [
      join(__dirname, 'bazarr-client.ts'),
      join(__dirname, 'bazarr-library.ts'),
      join(__dirname, 'post-job-notifier.ts')
    ]
    for (const file of files) {
      const source = readFileSync(file, 'utf8')
      expect(source).not.toContain('search-missing')
      expect(source).not.toContain('search-wanted')
    }
  })

  it('calls status, series, movies, and scan-disk PATCH endpoints with X-API-KEY', async () => {
    const server = await startFakeBazarr((req, res) => {
      if (req.url === '/api/system/status' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: { bazarr_version: '1.4.5', sonarr_version: '4.0.9' } }))
        return
      }
      if (req.url === '/api/series' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: [
              { sonarrSeriesId: 12, path: '/tv/Frieren', title: 'Frieren' },
              { sonarrSeriesId: 13, path: null }
            ],
            total: 2
          })
        )
        return
      }
      if (req.url === '/api/movies' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify({
            data: [{ radarrId: 77, path: '/movies/Akira (1988)/Akira (1988).mkv' }],
            total: 1
          })
        )
        return
      }
      if (req.url === '/api/series' && req.method === 'PATCH') {
        res.writeHead(204)
        res.end()
        return
      }
      if (req.url === '/api/movies' && req.method === 'PATCH') {
        res.writeHead(204)
        res.end()
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    const apiKey = 'bazarr_test_secret_key_001122'
    const { client, errorLog } = makeClient({ config: { url: server.url }, apiKey })

    expect(await client.testConnection()).toEqual({ version: '1.4.5' })
    expect(await client.listSeries()).toEqual([
      { sonarrSeriesId: 12, path: '/tv/Frieren', profileId: null }
    ])
    expect(await client.listMovies()).toEqual([
      { radarrId: 77, path: '/movies/Akira (1988)/Akira (1988).mkv', profileId: null }
    ])
    await client.scanSeries(12)
    await client.scanMovie(77)

    expect(server.requests).toHaveLength(5)
    for (const req of server.requests) {
      expect(req.headers['x-api-key']).toBe(apiKey)
      expect(req.headers.authorization).toBeUndefined()
      expect(req.body).not.toContain('search-missing')
      expect(req.body).not.toContain('search-wanted')
    }

    const seriesPatch = server.requests[3]
    expect(seriesPatch.method).toBe('PATCH')
    expect(seriesPatch.headers['content-type']).toContain('application/x-www-form-urlencoded')
    expect(Object.fromEntries(new URLSearchParams(seriesPatch.body))).toEqual({
      seriesid: '12',
      action: 'scan-disk'
    })

    const moviePatch = server.requests[4]
    expect(moviePatch.method).toBe('PATCH')
    expect(moviePatch.headers['content-type']).toContain('application/x-www-form-urlencoded')
    expect(Object.fromEntries(new URLSearchParams(moviePatch.body))).toEqual({
      radarrid: '77',
      action: 'scan-disk'
    })

    expect(errorLog).not.toHaveBeenCalled()
  })

  it('reads general.use_embedded_subs from /api/system/settings and returns unknown when absent', async () => {
    let payload: unknown = { general: { use_embedded_subs: true } }
    const server = await startFakeBazarr((req, res) => {
      if (req.url === '/api/system/settings' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(payload))
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    const { client } = makeClient({ config: { url: server.url }, apiKey: 'bazarr_settings_key_1' })

    expect(await client.readEmbeddedSubsSetting()).toBe('enabled')

    payload = { general: { use_embedded_subs: false } }
    expect(await client.readEmbeddedSubsSetting()).toBe('disabled')

    payload = { data: { general: { use_embedded_subs: 'False' } } }
    expect(await client.readEmbeddedSubsSetting()).toBe('disabled')

    payload = { general: { port: 6767 } }
    expect(await client.readEmbeddedSubsSetting()).toBe('unknown')

    payload = { general: { use_embedded_subs: 'maybe' } }
    expect(await client.readEmbeddedSubsSetting()).toBe('unknown')

    payload = {}
    expect(await client.readEmbeddedSubsSetting()).toBe('unknown')
  })

  describe('language rules (Bazarr fixtures)', () => {
    async function serve(settings: unknown): Promise<
      { client: BazarrClient; errorLog: ReturnType<typeof vi.fn> } & {
        requests: RecordedRequest[]
      }
    > {
      const server = await startFakeBazarr((req, res) => {
        const routes: Record<string, unknown> = {
          '/api/system/settings': settings,
          '/api/system/languages/profiles': fixtures.profiles,
          '/api/series': fixtures.series,
          '/api/movies': fixtures.movies
        }
        if (req.method === 'GET' && req.url && req.url in routes) {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify(routes[req.url]))
          return
        }
        res.writeHead(404)
        res.end()
      })
      activeServers.push(server)
      const made = makeClient({ config: { url: server.url }, apiKey: 'bazarr_rules_secret_key_77' })
      return { ...made, requests: server.requests }
    }

    it('reads general.language_equals as one-way BCP-47 pairs', async () => {
      const { client, requests, errorLog } = await serve(fixtures.settingsWithMappings)
      expect(await client.readLanguageEquivalences()).toEqual([
        { from: 'pt', to: 'pt-BR' },
        { from: 'es-MX', to: 'es-419' },
        { from: 'zh-TW', to: 'zh' }
      ])
      expect(requests).toHaveLength(1)
      expect(requests[0].url).toBe('/api/system/settings')
      expect(requests[0].headers['x-api-key']).toBe('bazarr_rules_secret_key_77')
      expect(errorLog).not.toHaveBeenCalled()
    })

    it('returns no equivalences when none are configured or the Bazarr version does not expose the key', async () => {
      const empty = await serve(fixtures.settingsWithoutMappings)
      expect(await empty.client.readLanguageEquivalences()).toEqual([])
      const old = await serve(fixtures.settingsBeforeMappings)
      expect(await old.client.readLanguageEquivalences()).toEqual([])
    })

    it('lists language profiles with the languages BakaSub can count', async () => {
      const { client } = await serve(fixtures.settingsWithMappings)
      expect(await client.listLanguageProfiles()).toEqual([
        { id: 1, name: 'Brasil', languages: ['pt-BR'] },
        { id: 2, name: 'Anime', languages: ['pt', 'en'] },
        { id: 3, name: 'Somente forçadas', languages: [] }
      ])
    })

    it('reads profileId from /api/series and /api/movies (null = no profile)', async () => {
      const { client } = await serve(fixtures.settingsWithMappings)
      expect((await client.listSeries()).map((s) => [s.sonarrSeriesId, s.profileId])).toEqual([
        [12, 2],
        [13, null],
        [14, 99]
      ])
      expect((await client.listMovies()).map((m) => [m.radarrId, m.profileId])).toEqual([
        [77, 1],
        [78, null],
        [79, 3]
      ])
    })

    it('rejects an unexpected profiles payload without leaking the key', async () => {
      const server = await startFakeBazarr((_req, res) => {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ oops: true }))
      })
      activeServers.push(server)
      const { client, errorLog } = makeClient({
        config: { url: server.url },
        apiKey: 'bazarr_rules_secret_key_77'
      })
      await expect(client.listLanguageProfiles()).rejects.toMatchObject({ code: 'UNREACHABLE' })
      expect(JSON.stringify(errorLog.mock.calls)).not.toContain('bazarr_rules_secret_key_77')
    })

    it.each([401, 403])('maps %i to UNAUTHORIZED and never logs the key', async (status) => {
      const server = await startFakeBazarr((_req, res) => {
        res.writeHead(status)
        res.end()
      })
      activeServers.push(server)
      const { client, errorLog } = makeClient({
        config: { url: server.url },
        apiKey: 'bazarr_rules_secret_key_77'
      })
      await expect(client.readLanguageEquivalences()).rejects.toMatchObject({
        code: 'UNAUTHORIZED'
      })
      await expect(client.listLanguageProfiles()).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
      expect(JSON.stringify(errorLog.mock.calls)).not.toContain('bazarr_rules_secret_key_77')
    })
  })

  it('preserves base subpath for reverse-proxied Bazarr URLs', async () => {
    const server = await startFakeBazarr((req, res) => {
      if (req.url === '/bazarr/api/system/status') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: { bazarr_version: '1.5.0' } }))
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    const { client } = makeClient({
      config: { url: `${server.url}/bazarr` },
      apiKey: 'bazarr_proxy_key_123456'
    })
    expect(await client.testConnection()).toEqual({ version: '1.5.0' })
  })

  it('reads the API key from IntegrationsService + SecretVault', async () => {
    const server = await startFakeBazarr((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ data: { bazarr_version: '1.4.4' } }))
    })
    activeServers.push(server)

    const db = await openTestDatabase()
    activeDbs.push(db)
    const settings = new SettingsService(new SettingsRepository(db.db))
    const vault = await SecretVault.open(new SecretsRepository(db.db), null)
    const integrations = new IntegrationsService(settings, vault)
    await integrations.set({
      id: 'bazarr',
      enabled: true,
      url: server.url,
      apiKey: 'bazarr_vault_secret_abcdef'
    })

    const client = new BazarrClient({
      getConfig: () => integrations.getConfig('bazarr'),
      getApiKey: () => integrations.getApiKey('bazarr')
    })

    expect(await client.testConnection()).toEqual({ version: '1.4.4' })
    expect(server.requests[0].headers['x-api-key']).toBe('bazarr_vault_secret_abcdef')
  })

  it('maps 401/403 to UNAUTHORIZED and other non-2xx statuses to HTTP_<status>', async () => {
    let status = 401
    const server = await startFakeBazarr((_req, res) => {
      res.writeHead(status)
      res.end('nope')
    })
    activeServers.push(server)

    const { client } = makeClient({ config: { url: server.url }, apiKey: 'bazarr_bad_key_123456' })

    await expect(client.testConnection()).rejects.toMatchObject({
      name: 'BazarrError',
      code: 'UNAUTHORIZED',
      status: 401
    })

    status = 403
    await expect(client.listSeries()).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      status: 403
    })

    status = 502
    await expect(client.scanSeries(1)).rejects.toMatchObject({
      code: 'HTTP_502',
      status: 502
    })

    status = 500
    await expect(client.scanMovie(2)).rejects.toMatchObject({
      code: 'HTTP_500',
      status: 500
    })
  })

  it('throws TIMEOUT when the server does not respond before the deadline', async () => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const server = await startFakeBazarr((_req, res) => {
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
      apiKey: 'bazarr_timeout_key_12345',
      timeoutMs: 40
    })

    await expect(client.testConnection()).rejects.toMatchObject({
      name: 'BazarrError',
      code: 'TIMEOUT'
    })
  })

  it('throws UNREACHABLE when connection is refused', async () => {
    const server = await startFakeBazarr((_req, res) => {
      res.end()
    })
    const closedUrl = server.url
    await server.close()

    const { client } = makeClient({
      config: { url: closedUrl },
      apiKey: 'bazarr_refused_key_12345'
    })

    await expect(client.testConnection()).rejects.toMatchObject({
      name: 'BazarrError',
      code: 'UNREACHABLE'
    })
  })

  it('never leaks the API key in logs or error messages', async () => {
    const longSecret = 'bazarr_super_secret_token_do_not_leak_987654'
    const shortSecret = 'b7z'

    for (const secret of [longSecret, shortSecret]) {
      const server = await startFakeBazarr((req, res) => {
        if (req.url === '/api/system/status') {
          res.writeHead(401)
          res.end(`rejected ${secret}`)
          return
        }
        if (req.url === '/api/series') {
          res.writeHead(500)
          res.end(`failed for ${secret}`)
          return
        }
        res.writeHead(200)
        res.end('not json')
      })
      activeServers.push(server)

      const { client, errorLog } = makeClient({ config: { url: server.url }, apiKey: secret })

      const failures: unknown[] = []
      await client.testConnection().catch((e) => failures.push(e))
      await client.listSeries().catch((e) => failures.push(e))
      await client.scanMovie(1).catch((e) => failures.push(e))

      const leakyFetch = vi.fn(async () => {
        throw new Error(`network error with X-API-KEY: ${secret}`)
      })
      const leakyLog = vi.fn()
      const leakyClient = new BazarrClient({
        getConfig: async () => ({ enabled: true, url: server.url, pathMappings: [] }),
        getApiKey: async () => secret,
        fetch: leakyFetch as unknown as typeof fetch,
        log: { error: leakyLog }
      })
      await leakyClient.testConnection().catch((e) => failures.push(e))

      const serializedErrors = failures
        .map((e) => (e instanceof Error ? `${e.name}:${e.message}` : String(e)))
        .join('\n')
      const serializedLogs = JSON.stringify([errorLog.mock.calls, leakyLog.mock.calls])

      expect(serializedErrors).not.toContain(secret)
      expect(serializedLogs).not.toContain(secret)
    }
  })

  it('makes zero network calls when disabled or unconfigured', async () => {
    const server = await startFakeBazarr((_req, res) => {
      res.writeHead(200)
      res.end('{}')
    })
    activeServers.push(server)

    const disabled = makeClient({
      config: { enabled: false, url: server.url },
      apiKey: 'bazarr_disabled_key_12345'
    })

    await expect(disabled.client.testConnection()).rejects.toBeInstanceOf(BazarrError)
    await expect(disabled.client.testConnection()).rejects.toMatchObject({ code: 'DISABLED' })
    await expect(disabled.client.readEmbeddedSubsSetting()).rejects.toMatchObject({
      code: 'DISABLED'
    })
    await expect(disabled.client.listSeries()).rejects.toMatchObject({ code: 'DISABLED' })
    await expect(disabled.client.listMovies()).rejects.toMatchObject({ code: 'DISABLED' })
    await expect(disabled.client.scanSeries(1)).rejects.toMatchObject({ code: 'DISABLED' })
    await expect(disabled.client.scanMovie(1)).rejects.toMatchObject({ code: 'DISABLED' })
    expect(server.requests).toHaveLength(0)

    const noKey = makeClient({ config: { enabled: true, url: server.url }, apiKey: null })
    await expect(noKey.client.testConnection()).rejects.toMatchObject({ code: 'UNCONFIGURED' })
    await expect(noKey.client.listSeries()).rejects.toMatchObject({ code: 'UNCONFIGURED' })
    await expect(noKey.client.scanSeries(1)).rejects.toMatchObject({ code: 'UNCONFIGURED' })
    expect(server.requests).toHaveLength(0)
  })

  it('tests draft url/apiKey overrides without altering saved config or vault', async () => {
    const server = await startFakeBazarr((req, res) => {
      if (req.url === '/api/system/status' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: { bazarr_version: '1.5.1' } }))
        return
      }
      if (req.url === '/api/system/settings' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ general: { use_embedded_subs: false } }))
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    const { client } = makeClient({ config: { enabled: true, url: '' }, apiKey: null })
    const draftKey = 'bazarr_draft_secret_9876'
    expect(await client.testConnection({ url: server.url, apiKey: draftKey })).toEqual({
      version: '1.5.1'
    })
    expect(await client.readEmbeddedSubsSetting({ url: server.url, apiKey: draftKey })).toBe(
      'disabled'
    )
    expect(server.requests).toHaveLength(2)
    expect(server.requests[0].headers['x-api-key']).toBe(draftKey)
    expect(server.requests[1].headers['x-api-key']).toBe(draftKey)
  })
})
