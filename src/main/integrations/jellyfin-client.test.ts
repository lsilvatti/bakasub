import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationConfig } from '../../shared/ipc-contract'
import { SecretsRepository } from '../database/repositories/secrets.repository'
import { SettingsRepository } from '../database/repositories/settings.repository'
import { openTestDatabase } from '../database/test-db'
import { SecretVault } from '../settings/secret-vault'
import { SettingsService } from '../settings/settings.service'
import { IntegrationsService } from './integrations.service'
import { JELLYFIN_TIMEOUT_MS, JellyfinClient, JellyfinError } from './jellyfin-client'

interface RecordedRequest {
  method: string
  url: string
  headers: Record<string, string | string[] | undefined>
  body: string
}

async function startFakeJellyfin(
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
}): { client: JellyfinClient; errorLog: ReturnType<typeof vi.fn> } {
  const errorLog = vi.fn()
  const config: IntegrationConfig = {
    enabled: true,
    url: '',
    pathMappings: [],
    ...opts.config
  }
  const client = new JellyfinClient({
    getConfig: async () => config,
    getApiKey: async () => opts.apiKey,
    log: { error: errorLog },
    timeoutMs: opts.timeoutMs
  })
  return { client, errorLog }
}

describe('JellyfinClient', () => {
  it('defaults to a 10 s per-call timeout', () => {
    expect(JELLYFIN_TIMEOUT_MS).toBe(10_000)
  })

  it('calls System/Info, VirtualFolders, Media/Updated, and Library/Refresh with MediaBrowser auth', async () => {
    const server = await startFakeJellyfin((req, res) => {
      if (req.url === '/System/Info' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ServerName: 'Home Jellyfin', Version: '10.10.3' }))
        return
      }
      if (req.url === '/Library/VirtualFolders' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify([
            { Name: 'Anime', Locations: ['/media/anime', '/media/ova'] },
            { Name: 'Collections', Locations: null }
          ])
        )
        return
      }
      if (req.url === '/Library/Media/Updated' && req.method === 'POST') {
        res.writeHead(204)
        res.end()
        return
      }
      if (req.url === '/Library/Refresh' && req.method === 'POST') {
        res.writeHead(204)
        res.end()
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    const apiKey = 'jf_test_secret_key_001122'
    const { client, errorLog } = makeClient({ config: { url: server.url }, apiKey })

    expect(await client.testConnection()).toEqual({
      serverName: 'Home Jellyfin',
      version: '10.10.3'
    })

    expect(await client.listLibraryFolders()).toEqual([
      { name: 'Anime', locations: ['/media/anime', '/media/ova'] },
      { name: 'Collections', locations: [] }
    ])

    await client.notifyPathsUpdated([
      '/media/anime/Show/ep01.pt-BR.srt',
      '/media/anime/Show/ep01.pt-BR.srt',
      '/media/anime/Show/ep02.mkv'
    ])

    await client.refreshAllLibraries()

    expect(server.requests).toHaveLength(4)
    for (const req of server.requests) {
      expect(req.headers.authorization).toBe(`MediaBrowser Token="${apiKey}"`)
    }
    expect(JSON.parse(server.requests[2].body)).toEqual({
      Updates: [
        { Path: '/media/anime/Show/ep01.pt-BR.srt', UpdateType: 'Modified' },
        { Path: '/media/anime/Show/ep02.mkv', UpdateType: 'Modified' }
      ]
    })
    expect(errorLog).not.toHaveBeenCalled()
  })

  it('preserves base subpath for reverse-proxied Jellyfin URLs', async () => {
    const server = await startFakeJellyfin((req, res) => {
      if (req.url === '/jellyfin/System/Info') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ServerName: 'Proxied', Version: '10.9.11' }))
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    const { client } = makeClient({
      config: { url: `${server.url}/jellyfin` },
      apiKey: 'jf_proxy_key_123456'
    })
    expect(await client.testConnection()).toEqual({ serverName: 'Proxied', version: '10.9.11' })
  })

  it('reads the API key from IntegrationsService + SecretVault', async () => {
    const server = await startFakeJellyfin((_req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify({ ServerName: 'Vaulted', Version: '10.10.0' }))
    })
    activeServers.push(server)

    const db = await openTestDatabase()
    activeDbs.push(db)
    const settings = new SettingsService(new SettingsRepository(db.db))
    const vault = await SecretVault.open(new SecretsRepository(db.db), null)
    const integrations = new IntegrationsService(settings, vault)
    await integrations.set({
      id: 'jellyfin',
      enabled: true,
      url: server.url,
      apiKey: 'jf_vault_secret_abcdef'
    })

    const client = new JellyfinClient({
      getConfig: () => integrations.getConfig('jellyfin'),
      getApiKey: () => integrations.getApiKey('jellyfin')
    })

    expect(await client.testConnection()).toEqual({ serverName: 'Vaulted', version: '10.10.0' })
    expect(server.requests[0].headers.authorization).toBe(
      'MediaBrowser Token="jf_vault_secret_abcdef"'
    )
  })

  it('maps 401/403 to UNAUTHORIZED and other non-2xx statuses to HTTP_<status>', async () => {
    let status = 401
    const server = await startFakeJellyfin((_req, res) => {
      res.writeHead(status)
      res.end('nope')
    })
    activeServers.push(server)

    const { client } = makeClient({ config: { url: server.url }, apiKey: 'jf_bad_key_123456' })

    await expect(client.testConnection()).rejects.toMatchObject({
      name: 'JellyfinError',
      code: 'UNAUTHORIZED',
      status: 401
    })

    status = 403
    await expect(client.listLibraryFolders()).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      status: 403
    })

    status = 502
    await expect(client.refreshAllLibraries()).rejects.toMatchObject({
      code: 'HTTP_502',
      status: 502
    })

    status = 500
    await expect(client.notifyPathsUpdated(['/movies/a.srt'])).rejects.toMatchObject({
      code: 'HTTP_500',
      status: 500
    })
  })

  it('throws TIMEOUT when the server does not respond before the deadline', async () => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const server = await startFakeJellyfin((_req, res) => {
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
      apiKey: 'jf_timeout_key_12345',
      timeoutMs: 40
    })

    await expect(client.testConnection()).rejects.toMatchObject({
      name: 'JellyfinError',
      code: 'TIMEOUT'
    })
  })

  it('throws UNREACHABLE when connection is refused', async () => {
    const server = await startFakeJellyfin((_req, res) => {
      res.end()
    })
    const closedUrl = server.url
    await server.close()

    const { client } = makeClient({
      config: { url: closedUrl },
      apiKey: 'jf_refused_key_12345'
    })

    await expect(client.testConnection()).rejects.toMatchObject({
      name: 'JellyfinError',
      code: 'UNREACHABLE'
    })
  })

  it('never leaks the API key or Authorization header in logs or error messages', async () => {
    const longSecret = 'jf_super_secret_token_do_not_leak_987654'
    const shortSecret = 'k9x'

    for (const secret of [longSecret, shortSecret]) {
      const server = await startFakeJellyfin((req, res) => {
        if (req.url === '/System/Info') {
          res.writeHead(401)
          res.end(`rejected ${secret}`)
          return
        }
        if (req.url === '/Library/VirtualFolders') {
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
      await client.listLibraryFolders().catch((e) => failures.push(e))
      await client.refreshAllLibraries().catch((e) => failures.push(e))

      // Also test a fetch rejection that embeds the token/header in its own Error message.
      const leakyFetch = vi.fn(async () => {
        throw new Error(`network error with Authorization: MediaBrowser Token="${secret}"`)
      })
      const leakyLog = vi.fn()
      const leakyClient = new JellyfinClient({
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
      expect(serializedErrors).not.toContain('MediaBrowser Token')
      expect(serializedLogs).not.toContain(secret)
      expect(serializedLogs).not.toContain(`Token="${secret}"`)
    }
  })

  it('makes zero network calls when the integration is disabled or unconfigured', async () => {
    const server = await startFakeJellyfin((_req, res) => {
      res.writeHead(200)
      res.end('{}')
    })
    activeServers.push(server)

    const disabled = makeClient({
      config: { enabled: false, url: server.url },
      apiKey: 'jf_disabled_key_12345'
    })

    await expect(disabled.client.testConnection()).rejects.toBeInstanceOf(JellyfinError)
    await expect(disabled.client.testConnection()).rejects.toMatchObject({ code: 'DISABLED' })
    await expect(disabled.client.listLibraryFolders()).rejects.toMatchObject({ code: 'DISABLED' })
    await expect(disabled.client.refreshAllLibraries()).rejects.toMatchObject({ code: 'DISABLED' })
    await expect(disabled.client.notifyPathsUpdated(['/movies/a.srt'])).resolves.toBeUndefined()
    expect(server.requests).toHaveLength(0)

    const noKey = makeClient({ config: { enabled: true, url: server.url }, apiKey: null })
    await expect(noKey.client.testConnection()).rejects.toMatchObject({ code: 'UNCONFIGURED' })
    await expect(noKey.client.listLibraryFolders()).rejects.toMatchObject({ code: 'UNCONFIGURED' })
    await expect(noKey.client.refreshAllLibraries()).rejects.toMatchObject({ code: 'UNCONFIGURED' })
    await expect(noKey.client.notifyPathsUpdated(['/movies/a.srt'])).rejects.toMatchObject({
      code: 'UNCONFIGURED'
    })
    expect(server.requests).toHaveLength(0)

    const emptyPaths = makeClient({
      config: { enabled: true, url: server.url },
      apiKey: 'jf_enabled_key_12345'
    })
    await emptyPaths.client.notifyPathsUpdated([])
    expect(server.requests).toHaveLength(0)
  })

  it('tests draft url/apiKey overrides without altering saved config or vault', async () => {
    const server = await startFakeJellyfin((req, res) => {
      if (req.url === '/System/Info' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ServerName: 'Draft JF', Version: '10.10.4' }))
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    const { client } = makeClient({ config: { enabled: true, url: '' }, apiKey: null })
    const draftKey = 'jf_draft_secret_9876'
    expect(await client.testConnection({ url: server.url, apiKey: draftKey })).toEqual({
      serverName: 'Draft JF',
      version: '10.10.4'
    })
    expect(server.requests).toHaveLength(1)
    expect(server.requests[0].headers.authorization).toBe(`MediaBrowser Token="${draftKey}"`)
  })
})
