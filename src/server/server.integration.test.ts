import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync
} from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { IpcResult, Job, JobProgressEvent } from '../shared/ipc-contract'
import { bootServer, type RunningServer } from './boot'
import { serverPaths, type ServerConfig } from './config'

/**
 * The real server, end to end: boots the same core as the desktop on a temporary data dir,
 * creates a job over HTTP and follows it over SSE. No network: the job extracts from a file
 * that is not a video, with no mkvtoolnix on the PATH, so it fails fast after it started.
 */

interface Frame {
  event: string
  data: unknown
}

/** Reads SSE frames from a streamed response until `until` matches one or the stream ends. */
async function readFrames(
  res: Response,
  until: (f: Frame) => boolean,
  timeoutMs = 10_000
): Promise<Frame[]> {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader()
  const frames: Frame[] = []
  let buffer = ''
  const deadline = setTimeout(() => void reader.cancel(), timeoutMs)
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return frames
      buffer += value
      let end: number
      while ((end = buffer.indexOf('\n\n')) >= 0) {
        const raw = buffer.slice(0, end)
        buffer = buffer.slice(end + 2)
        const event = /^event: (.*)$/m.exec(raw)?.[1]
        const data = /^data: (.*)$/m.exec(raw)?.[1]
        if (!event || data === undefined) continue
        const frame = { event, data: JSON.parse(data) as unknown }
        frames.push(frame)
        if (until(frame)) return frames
      }
    }
  } finally {
    clearTimeout(deadline)
    await reader.cancel().catch(() => undefined)
  }
}

describe('headless server', () => {
  const masterKey = (): string => readFileSync(join(dir, 'config', 'master_key'), 'utf8').trim()
  let dir: string
  let server: RunningServer
  let cookie: string
  let readKey: string
  const lines: string[] = []

  const invoke = async <T>(
    channel: string,
    body?: unknown,
    headers: Record<string, string> = { cookie }
  ): Promise<[number, IpcResult<T>]> => {
    const res = await fetch(`${server.url}/api/invoke/${channel}`, {
      method: 'POST',
      headers: {
        ...headers,
        ...(body === undefined ? {} : { 'content-type': 'application/json' })
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) })
    })
    return [res.status, (await res.json()) as IpcResult<T>]
  }

  beforeAll(async () => {
    dir = mkdtempSync(join(tmpdir(), 'bakasub-server-'))
    mkdirSync(join(dir, 'media', 'Show'), { recursive: true })
    mkdirSync(join(dir, 'outside'), { recursive: true })
    mkdirSync(join(dir, 'web'))
    mkdirSync(join(dir, 'config'))
    writeFileSync(join(dir, 'media', 'Show', 'ep01.mkv'), 'x')
    writeFileSync(join(dir, 'outside', 'secret.mkv'), 'x')
    writeFileSync(join(dir, 'outside', 'secret.srt'), '1\n00:00:01,000 --> 00:00:02,000\nhi\n')
    symlinkSync(join(dir, 'outside', 'secret.mkv'), join(dir, 'media', 'escape.mkv'))
    writeFileSync(join(dir, 'web', 'index.html'), '<!doctype html><div id="root"></div>')
    const config: ServerConfig = {
      paths: serverPaths(join(dir, 'data'), join(dir, 'config'), resolve('drizzle')),
      host: '127.0.0.1',
      port: 0,
      trustProxy: [],
      allowedHosts: [],
      logLevel: 'info',
      mediaDirs: [join(dir, 'media'), join(dir, 'output-not-mounted')],
      webDir: join(dir, 'web')
    }
    server = await bootServer({
      config,
      version: '9.9.9',
      // System tools only, and none on the PATH: nothing is downloaded or found.
      env: {
        PATH: join(dir, 'empty')
      },
      stdout: (line) => void lines.push(line)
    })
    const setupCode = /enter the setup code ([A-Z2-7]{4}-[A-Z2-7]{4})/.exec(lines.join(''))?.[1]
    expect(setupCode).toBeDefined()
    // Until setup, the UI answers nothing but the public routes.
    const blocked = await fetch(`${server.url}/api/invoke/jobs:list`, { method: 'POST' })
    expect(blocked.status).toBe(401)
    const login = await fetch(`${server.url}/api/auth/setup`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        method: 'forms',
        username: 'admin',
        password: 'password123',
        setupCode
      })
    })
    expect(login.status).toBe(200)
    const authFile = readFileSync(join(dir, 'config', 'auth.json'), 'utf8')
    expect(authFile).not.toContain('password123')
    if (process.platform !== 'win32')
      expect(statSync(join(dir, 'config', 'auth.json')).mode & 0o777).toBe(0o600)
    const setCookie = login.headers.get('set-cookie') ?? ''
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('SameSite=Lax')
    cookie = setCookie.split(';')[0]
  })

  afterAll(async () => {
    await server?.close()
    rmSync(dir, { recursive: true, force: true })
  })

  it('answers /healthz', async () => {
    const res = await fetch(`${server.url}/healthz`)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: 'ok' })
  })

  it('runs operations with the IPC envelope', async () => {
    const [status, info] = await invoke<{ version: string; isDev: boolean }>('app:get-info')
    expect(status).toBe(200)
    expect(info).toMatchObject({ ok: true, data: { version: '9.9.9', isDev: false } })

    // The vault is keyed by the generated config/master_key, not stored raw.
    const [, key] = await invoke('settings:api-key-status')
    expect(key).toEqual({ ok: true, data: { present: false, protection: 'os' } })

    const [bad, invalid] = await invoke('jobs:get', { id: 5 })
    expect(bad).toBe(400)
    expect(invalid).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } })

    const [missing, unknown] = await invoke('nope:nothing')
    expect(missing).toBe(404)
    expect(unknown.ok).toBe(false)
  })

  it('persists integration config and write-only API keys over HTTP', async () => {
    const [initialStatus, initial] = await invoke('integrations:get', { id: 'jellyfin' })
    expect(initialStatus).toBe(200)
    expect(initial).toEqual({
      ok: true,
      data: { enabled: false, url: '', pathMappings: [], hasKey: false }
    })

    const secret = 'jf_http_secret_token_abc123'
    const [saveStatus, saved] = await invoke('integrations:set', {
      id: 'jellyfin',
      enabled: true,
      url: 'http://jellyfin.lan:8096/',
      pathMappings: [{ from: '/media', to: '/data/media' }],
      apiKey: secret
    })
    expect(saveStatus).toBe(200)
    expect(saved).toEqual({
      ok: true,
      data: {
        enabled: true,
        url: 'http://jellyfin.lan:8096',
        pathMappings: [{ from: '/media', to: '/data/media' }],
        hasKey: true
      }
    })
    expect(JSON.stringify(saved)).not.toContain(secret)

    const [getStatus, fetched] = await invoke('integrations:get', { id: 'jellyfin' })
    expect(getStatus).toBe(200)
    expect(fetched).toEqual(saved)
    expect(JSON.stringify(fetched)).not.toContain(secret)

    const [badStatus, bad] = await invoke('integrations:set', {
      id: 'jellyfin',
      url: 'http://user:pass@jellyfin.lan:8096'
    })
    expect(badStatus).toBe(400)
    expect(bad).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } })

    const [clearStatus, cleared] = await invoke('integrations:clear-key', { id: 'jellyfin' })
    expect(clearStatus).toBe(200)
    expect(cleared).toMatchObject({ ok: true, data: { hasKey: false } })

    expect(lines.join('')).not.toContain(secret)
    expect(readFileSync(join(dir, 'data', 'logs', 'main.log'), 'utf8')).not.toContain(secret)
  })

  it('proxies Jellyfin test, folders, and refresh over HTTP without leaking the key', async () => {
    let authStatus = 200
    const jfKey = 'jf_http_integration_secret_7890'
    const seenHeaders: Array<string | undefined> = []
    const fakeJf = createServer((req, res) => {
      seenHeaders.push(req.headers.authorization)
      if (authStatus !== 200) {
        res.writeHead(authStatus)
        res.end('unauthorized')
        return
      }
      if (req.url === '/System/Info' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ ServerName: 'HTTP Jellyfin', Version: '10.10.3' }))
        return
      }
      if (req.url === '/Library/VirtualFolders' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify([{ Name: 'Series', Locations: ['/media/series'] }]))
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
    await new Promise<void>((resolveReady) => fakeJf.listen(0, '127.0.0.1', () => resolveReady()))
    const jfPort = (fakeJf.address() as AddressInfo).port

    try {
      const [setStatus] = await invoke('integrations:set', {
        id: 'jellyfin',
        enabled: true,
        url: `http://127.0.0.1:${jfPort}`,
        apiKey: jfKey
      })
      expect(setStatus).toBe(200)

      const [testStatus, testRes] = await invoke('integrations:jellyfin-test')
      expect(testStatus).toBe(200)
      expect(testRes).toEqual({
        ok: true,
        data: { serverName: 'HTTP Jellyfin', version: '10.10.3' }
      })

      const [foldersStatus, foldersRes] = await invoke('integrations:jellyfin-folders')
      expect(foldersStatus).toBe(200)
      expect(foldersRes).toEqual({
        ok: true,
        data: [{ name: 'Series', locations: ['/media/series'] }]
      })

      const [refreshStatus, refreshRes] = await invoke('integrations:jellyfin-refresh')
      expect(refreshStatus).toBe(200)
      expect(refreshRes).toEqual({ ok: true, data: { refreshed: true } })

      const [attemptStatus, attemptRes] = await invoke('integrations:last-attempt', {
        id: 'jellyfin'
      })
      expect(attemptStatus).toBe(200)
      expect(attemptRes).toEqual({ ok: true, data: null })

      expect(seenHeaders).toEqual([
        `MediaBrowser Token="${jfKey}"`,
        `MediaBrowser Token="${jfKey}"`,
        `MediaBrowser Token="${jfKey}"`
      ])

      // A 401 from Jellyfin must map to 422 JELLYFIN_AUTH, never 401 (which signs out the web session).
      authStatus = 401
      const [failStatus, failRes] = await invoke('integrations:jellyfin-test')
      expect(failStatus).toBe(422)
      expect(failRes).toMatchObject({ ok: false, error: { code: 'JELLYFIN_AUTH' } })

      // Reset to clean state for later tests.
      await invoke('integrations:set', {
        id: 'jellyfin',
        enabled: false,
        url: '',
        apiKey: null
      })

      expect(lines.join('')).not.toContain(jfKey)
      expect(readFileSync(join(dir, 'data', 'logs', 'main.log'), 'utf8')).not.toContain(jfKey)
    } finally {
      await new Promise<void>((resolveClose) => fakeJf.close(() => resolveClose()))
    }
  })

  it('proxies Bazarr test over HTTP with X-API-KEY without leaking the key', async () => {
    let authStatus = 200
    const bzKey = 'bz_http_integration_secret_7890'
    const seenHeaders: Array<string | string[] | undefined> = []
    const fakeBz = createServer((req, res) => {
      seenHeaders.push(req.headers['x-api-key'])
      if (authStatus !== 200) {
        res.writeHead(authStatus)
        res.end('unauthorized')
        return
      }
      if (req.url === '/api/system/status' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: { bazarr_version: '1.4.5' } }))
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
    await new Promise<void>((resolveReady) => fakeBz.listen(0, '127.0.0.1', () => resolveReady()))
    const bzPort = (fakeBz.address() as AddressInfo).port

    try {
      const [setStatus] = await invoke('integrations:set', {
        id: 'bazarr',
        enabled: true,
        url: `http://127.0.0.1:${bzPort}`,
        apiKey: bzKey
      })
      expect(setStatus).toBe(200)

      const [testStatus, testRes] = await invoke('integrations:bazarr-test')
      expect(testStatus).toBe(200)
      expect(testRes).toEqual({
        ok: true,
        data: { version: '1.4.5', embeddedSubs: 'disabled' }
      })

      const [attemptStatus, attemptRes] = await invoke('integrations:last-attempt', {
        id: 'bazarr'
      })
      expect(attemptStatus).toBe(200)
      expect(attemptRes).toEqual({ ok: true, data: null })

      expect(seenHeaders).toEqual([bzKey, bzKey])

      // A 401 from Bazarr must map to 422 BAZARR_AUTH, never 401.
      authStatus = 401
      const [failStatus, failRes] = await invoke('integrations:bazarr-test')
      expect(failStatus).toBe(422)
      expect(failRes).toMatchObject({ ok: false, error: { code: 'BAZARR_AUTH' } })

      await invoke('integrations:set', {
        id: 'bazarr',
        enabled: false,
        url: '',
        apiKey: null
      })

      expect(lines.join('')).not.toContain(bzKey)
      expect(readFileSync(join(dir, 'data', 'logs', 'main.log'), 'utf8')).not.toContain(bzKey)
    } finally {
      await new Promise<void>((resolveClose) => fakeBz.close(() => resolveClose()))
    }
  })

  it('proxies Sonarr and Radarr v3 test and rootfolder over HTTP with X-Api-Key without leaking keys', async () => {
    let authStatus = 200
    const snKey = 'sn_http_integration_secret_1111'
    const rdKey = 'rd_http_integration_secret_2222'
    const seenHeaders: Array<string | string[] | undefined> = []
    const fakeArr = createServer((req, res) => {
      seenHeaders.push(req.headers['x-api-key'])
      if (authStatus !== 200) {
        res.writeHead(authStatus)
        res.end('unauthorized')
        return
      }
      if (req.url === '/sonarr/api/v3/system/status' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ appName: 'Sonarr', version: '4.0.9.2244' }))
        return
      }
      if (req.url === '/sonarr/api/v3/rootfolder' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify([{ id: 1, path: '/tv', accessible: true, freeSpace: 5000 }]))
        return
      }
      if (req.url === '/radarr/api/v3/system/status' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ appName: 'Radarr', version: '5.14.0.9383' }))
        return
      }
      if (req.url === '/radarr/api/v3/rootfolder' && req.method === 'GET') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify([{ id: 1, path: '/movies', accessible: true, freeSpace: 9000 }]))
        return
      }
      res.writeHead(404)
      res.end()
    })
    await new Promise<void>((resolveReady) => fakeArr.listen(0, '127.0.0.1', () => resolveReady()))
    const arrPort = (fakeArr.address() as AddressInfo).port

    try {
      await invoke('integrations:set', {
        id: 'sonarr',
        enabled: true,
        url: `http://127.0.0.1:${arrPort}/sonarr`,
        apiKey: snKey
      })
      await invoke('integrations:set', {
        id: 'radarr',
        enabled: true,
        url: `http://127.0.0.1:${arrPort}/radarr`,
        apiKey: rdKey
      })

      expect(await invoke('integrations:sonarr-test')).toEqual([
        200,
        { ok: true, data: { appName: 'Sonarr', version: '4.0.9.2244' } }
      ])
      expect(await invoke('integrations:sonarr-folders')).toEqual([
        200,
        { ok: true, data: [{ id: 1, path: '/tv', accessible: true, freeSpace: 5000 }] }
      ])
      expect(await invoke('integrations:radarr-test')).toEqual([
        200,
        { ok: true, data: { appName: 'Radarr', version: '5.14.0.9383' } }
      ])
      expect(await invoke('integrations:radarr-folders')).toEqual([
        200,
        { ok: true, data: [{ id: 1, path: '/movies', accessible: true, freeSpace: 9000 }] }
      ])
      expect(seenHeaders).toEqual([snKey, snKey, rdKey, rdKey])

      // A 401 from Sonarr/Radarr must map to 422 SONARR_AUTH / RADARR_AUTH, never 401.
      authStatus = 401
      const [snFailStatus, snFailRes] = await invoke('integrations:sonarr-test')
      expect(snFailStatus).toBe(422)
      expect(snFailRes).toMatchObject({ ok: false, error: { code: 'SONARR_AUTH' } })

      const [rdFailStatus, rdFailRes] = await invoke('integrations:radarr-test')
      expect(rdFailStatus).toBe(422)
      expect(rdFailRes).toMatchObject({ ok: false, error: { code: 'RADARR_AUTH' } })

      await invoke('integrations:set', { id: 'sonarr', enabled: false, url: '', apiKey: null })
      await invoke('integrations:set', { id: 'radarr', enabled: false, url: '', apiKey: null })

      // Unknown Sonarr/Radarr artwork IDs must answer 404 with zero upstream calls.
      const beforeArt = seenHeaders.length
      const unknownArr = await fetch(`${server.url}/artwork/sonarr/999/poster`, {
        headers: { cookie }
      })
      expect(unknownArr.status).toBe(404)
      expect(seenHeaders).toHaveLength(beforeArt)

      expect(lines.join('')).not.toContain(snKey)
      expect(lines.join('')).not.toContain(rdKey)
      const mainLog = readFileSync(join(dir, 'data', 'logs', 'main.log'), 'utf8')
      expect(mainLog).not.toContain(snKey)
      expect(mainLog).not.toContain(rdKey)
    } finally {
      await new Promise<void>((resolveClose) => fakeArr.close(() => resolveClose()))
    }
  })

  it('exposes Sonarr and Radarr subtitle discovery and coverage over HTTP', async () => {
    const showDir = join(dir, 'media', 'Frieren', 'Season 01')
    const movieDir = join(dir, 'media', 'Akira')
    mkdirSync(showDir, { recursive: true })
    mkdirSync(movieDir, { recursive: true })
    writeFileSync(join(showDir, 'Frieren.S01E01.mkv'), '')
    writeFileSync(join(showDir, 'Frieren.S01E01.pt-BR.ass'), '')
    writeFileSync(join(movieDir, 'Akira.mkv'), '')
    writeFileSync(join(movieDir, 'Akira.pt-BR.forced.srt'), '')

    const fakeArr = createServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      if (req.url === '/sonarr/api/v3/series') {
        res.end(
          JSON.stringify([
            {
              id: 12,
              title: 'Frieren',
              year: 2023,
              path: '/remote/tv/Frieren',
              status: 'continuing',
              originalLanguage: { name: 'Japanese' }
            }
          ])
        )
        return
      }
      if (req.url === '/sonarr/api/v3/episode?seriesId=12') {
        res.end(
          JSON.stringify([
            {
              id: 501,
              seriesId: 12,
              episodeFileId: 101,
              seasonNumber: 1,
              episodeNumber: 1,
              title: 'Journey',
              hasFile: true
            }
          ])
        )
        return
      }
      if (req.url === '/sonarr/api/v3/episodefile?seriesId=12') {
        res.end(
          JSON.stringify([
            {
              id: 101,
              seriesId: 12,
              seasonNumber: 1,
              path: '/remote/tv/Frieren/Season 01/Frieren.S01E01.mkv',
              mediaInfo: { subtitles: 'eng', audioLanguages: 'jpn' }
            }
          ])
        )
        return
      }
      if (req.url === '/radarr/api/v3/movie') {
        res.end(
          JSON.stringify([
            {
              id: 77,
              title: 'Akira',
              year: 1988,
              path: '/remote/movies/Akira',
              hasFile: true,
              movieFile: {
                id: 301,
                path: '/remote/movies/Akira/Akira.mkv',
                mediaInfo: { subtitles: 'eng', audioLanguages: 'jpn' }
              }
            }
          ])
        )
        return
      }
      res.writeHead(404)
      res.end()
    })
    await new Promise<void>((resolveReady) => fakeArr.listen(0, '127.0.0.1', () => resolveReady()))
    const arrPort = (fakeArr.address() as AddressInfo).port

    try {
      await invoke('settings:update', { 'translation.defaultTargetLang': 'pt-BR' })
      await invoke('integrations:set', {
        id: 'sonarr',
        enabled: true,
        url: `http://127.0.0.1:${arrPort}/sonarr`,
        apiKey: 'sn_lib_test_key_1234',
        pathMappings: [{ from: '/remote/tv', to: join(dir, 'media') }]
      })
      await invoke('integrations:set', {
        id: 'radarr',
        enabled: true,
        url: `http://127.0.0.1:${arrPort}/radarr`,
        apiKey: 'rd_lib_test_key_5678',
        pathMappings: [{ from: '/remote/movies', to: join(dir, 'media') }]
      })

      const [seriesDetailStatus, seriesDetailRes] = await invoke('library:sonarr-series-detail', {
        seriesId: 12
      })
      expect(seriesDetailStatus).toBe(200)
      expect(seriesDetailRes).toMatchObject({
        ok: true,
        data: {
          targetLang: 'pt-BR',
          coverage: { covered: 1, total: 1, missingFiles: 0, warningsCount: 0 },
          episodes: [
            {
              id: 501,
              covered: true,
              fileMissing: false,
              subtitles: [
                { source: 'embedded', language: 'en', forced: false, sdh: false },
                {
                  source: 'external',
                  language: 'pt-BR',
                  forced: false,
                  sdh: false,
                  format: 'ass',
                  path: join(showDir, 'Frieren.S01E01.pt-BR.ass')
                }
              ]
            }
          ]
        }
      })

      const [movieDetailStatus, movieDetailRes] = await invoke('library:radarr-movie-detail', {
        movieId: 77
      })
      expect(movieDetailStatus).toBe(200)
      expect(movieDetailRes).toMatchObject({
        ok: true,
        data: {
          targetLang: 'pt-BR',
          coverage: {
            state: 'ready',
            covered: false, // Akira.pt-BR.forced.srt does NOT cover pt-BR
            fileMissing: false,
            subtitles: [
              { source: 'embedded', language: 'en', forced: false, sdh: false },
              {
                source: 'external',
                language: 'pt-BR',
                forced: true,
                sdh: false,
                format: 'srt',
                path: join(movieDir, 'Akira.pt-BR.forced.srt')
              }
            ]
          }
        }
      })

      await invoke('integrations:set', { id: 'sonarr', enabled: false, url: '', apiKey: null })
      await invoke('integrations:set', { id: 'radarr', enabled: false, url: '', apiKey: null })
    } finally {
      await new Promise<void>((resolveClose) => fakeArr.close(() => resolveClose()))
    }
  })

  it('requires authentication and enforces read-only API key boundaries', async () => {
    const [unauthStatus] = await invoke('jobs:list', undefined, {})
    expect(unauthStatus).toBe(401)

    const [badKeyStatus] = await invoke('jobs:list', undefined, { 'x-api-key': 'bsk_invalid_key' })
    expect(badKeyStatus).toBe(401)

    const [rotStatus, rotated] = await invoke<{ present: boolean; key: string }>(
      'settings:rotate-dashboard-key'
    )
    expect(rotStatus).toBe(200)
    if (!rotated.ok) throw new Error(rotated.error.message)
    readKey = rotated.data.key
    expect(rotated.data.present).toBe(true)
    expect(readKey.startsWith('bsk_')).toBe(true)

    const [uiWithReadKey] = await invoke('jobs:list', undefined, {
      'x-api-key': rotated.data.key
    })
    expect(uiWithReadKey).toBe(403)

    const [uiWithBearer] = await invoke('jobs:list', undefined, {
      authorization: `Bearer ${rotated.data.key}`
    })
    expect(uiWithBearer).toBe(403)

    // The read-only API key must never appear in stdout or the log file.
    expect(lines.join('')).not.toContain(rotated.data.key)
    expect(readFileSync(join(dir, 'data', 'logs', 'main.log'), 'utf8')).not.toContain(
      rotated.data.key
    )

    // Preset and log upload/download routes sit behind UI session auth (401 unauth, 403 read-only key).
    for (const req of [
      { url: `${server.url}/api/logs/export`, method: 'GET' },
      {
        url: `${server.url}/api/presets/export`,
        method: 'POST',
        body: JSON.stringify({ ids: ['builtin:series'] }),
        ct: true
      },
      {
        url: `${server.url}/api/presets/import`,
        method: 'POST',
        body: JSON.stringify({ text: '{}' }),
        ct: true
      }
    ]) {
      const unauth = await fetch(req.url, {
        method: req.method,
        ...(req.ct ? { headers: { 'content-type': 'application/json' }, body: req.body } : {})
      })
      expect(unauth.status, `unauth ${req.url}`).toBe(401)
      const readonly = await fetch(req.url, {
        method: req.method,
        headers: {
          'x-api-key': rotated.data.key,
          ...(req.ct ? { 'content-type': 'application/json' } : {})
        },
        ...(req.body ? { body: req.body } : {})
      })
      expect(readonly.status, `readonly ${req.url}`).toBe(403)
    }
  })

  it('exports presets, imports presets and exports logs with an authenticated session', async () => {
    const exp = await fetch(`${server.url}/api/presets/export`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ ids: ['builtin:series'] })
    })
    expect(exp.status).toBe(200)
    expect(exp.headers.get('content-disposition')).toContain('Series.json')
    const exportedText = await exp.text()

    const imp = await fetch(`${server.url}/api/presets/import`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({ text: exportedText, onConflict: 'rename', fileName: 'Series.json' })
    })
    expect(imp.status).toBe(200)
    expect(await imp.json()).toMatchObject({
      ok: true,
      data: {
        path: 'Series.json',
        imported: [{ name: 'Series (imported)' }],
        skipped: []
      }
    })

    const logsRes = await fetch(`${server.url}/api/logs/export`, { headers: { cookie } })
    expect(logsRes.status).toBe(200)
    expect(logsRes.headers.get('content-disposition')).toContain('bakasub-logs-')
    const logText = await logsRes.text()
    expect(logText).toContain('database ready at')
    expect(logText).not.toContain(masterKey())
    expect(logText).not.toContain(readKey)

    const jobLogs = await fetch(`${server.url}/api/logs/export?jobId=no-such-job`, {
      headers: { cookie }
    })
    expect(jobLogs.status).toBe(200)
    expect(jobLogs.headers.get('content-disposition')).toContain('bakasub-logs-no-such-')
    expect(await jobLogs.text()).toBe('')
  })

  it('serves the web UI and picks files only from the mounted folders', async () => {
    const page = await fetch(`${server.url}/`)
    expect(page.headers.get('content-security-policy')).toContain("default-src 'self'")
    expect(await page.text()).toContain('id="root"')

    const roots = (await (
      await fetch(`${server.url}/api/fs/list`, { headers: { cookie } })
    ).json()) as IpcResult<{
      entries: { path: string }[]
    }>
    // The missing folder is left out (and logged), not offered.
    expect(roots).toMatchObject({ ok: true, data: { entries: [{ path: join(dir, 'media') }] } })

    const episode = join(dir, 'media', 'Show', 'ep01.mkv')
    const [, picked] = await invoke('dialog:open-files', {
      kind: 'media',
      multiple: true,
      selection: [episode, join(dir, 'data', 'bakasub.db'), '/etc/passwd']
    })
    expect(picked).toEqual({ ok: true, data: { paths: [episode] } })
    const [status, outside] = await invoke('dialog:open-folder', { selection: dir })
    expect(status).toBe(422)
    expect(outside).toMatchObject({ ok: false, error: { code: 'INVALID_PATH' } })
  })

  it('reports auto-update as unsupported', async () => {
    const [, state] = await invoke<{ state: string }>('app:get-update-state')
    expect(state).toMatchObject({ ok: true, data: { state: 'unsupported' } })
    const [status, download] = await invoke('app:download-update')
    expect(status).toBe(422)
    expect(download).toMatchObject({ ok: false, error: { code: 'UPDATE_UNSUPPORTED' } })
  })

  it('rejects paths outside the media volumes and symlinks escaping roots on all channels', async () => {
    const outsideMkv = join(dir, 'outside', 'secret.mkv')
    const outsideSrt = join(dir, 'outside', 'secret.srt')
    const escapeSymlink = join(dir, 'media', 'escape.mkv')
    const inRootMkv = join(dir, 'media', 'Show', 'ep01.mkv')

    const checks: [string, unknown][] = [
      ['media:probe', { path: outsideMkv }],
      ['media:probe', { path: escapeSymlink }],
      ['files:inspect', { path: outsideSrt }],
      ['jobs:create', { kind: 'extract', source: outsideMkv, trackIds: [0] }],
      ['jobs:create', { kind: 'extract', source: escapeSymlink, trackIds: [0] }],
      ['jobs:create', { kind: 'pipeline', source: inRootMkv, subtitle: { path: outsideSrt } }],
      ['jobs:start-preview', { kind: 'extract', source: outsideMkv, trackIds: [0] }],
      ['batches:plan', { kind: 'extract', source: { type: 'folder', path: join(dir, 'outside') } }],
      ['batches:plan', { kind: 'extract', source: { type: 'files', paths: [escapeSymlink] } }],
      [
        'batches:create',
        { kind: 'extract', root: join(dir, 'outside'), items: [{ path: inRootMkv }] }
      ],
      [
        'batches:create',
        { kind: 'extract', root: join(dir, 'media'), items: [{ path: outsideMkv }] }
      ]
    ]

    for (const [ch, payload] of checks) {
      const [status, res] = await invoke(ch, payload)
      expect(status, `${ch} ${JSON.stringify(payload)}`).toBe(422)
      expect(res).toMatchObject({ ok: false, error: { code: 'INVALID_PATH' } })
    }
  })

  it('accepts an OpenSubtitles download as a subtitle input only', async () => {
    // Where `subtitles:download` saves files (`SubtitleSourceService`, `<cache>/opensubtitles`).
    const cacheDir = join(dir, 'data', 'cache', 'opensubtitles')
    mkdirSync(cacheDir, { recursive: true })
    const downloaded = join(cacheDir, '4242.srt')
    writeFileSync(downloaded, '1\n00:00:01,000 --> 00:00:02,000\nhi\n')
    const inRootMkv = join(dir, 'media', 'Show', 'ep01.mkv')

    const [inspectStatus, inspected] = await invoke('files:inspect', { path: downloaded })
    expect(inspectStatus).toBe(200)
    expect(inspected.ok).toBe(true)

    const pipeline = { kind: 'pipeline', source: inRootMkv, subtitle: { path: downloaded } }
    const [, preview] = await invoke('jobs:start-preview', pipeline)
    expect(preview).toMatchObject({ ok: true })
    // `checkPaths` runs before the handler: without a model, the job stops right after the path
    // check, so no job is left behind for the dashboard counts below.
    const [, created] = await invoke('jobs:create', pipeline)
    expect(created).toMatchObject({ ok: false, error: { code: 'MODEL_NOT_SET' } })

    const blocked: [string, unknown][] = [
      ['jobs:create', { kind: 'translate', source: downloaded }],
      [
        'jobs:start-preview',
        { kind: 'pipeline', source: downloaded, subtitle: { path: downloaded } }
      ],
      ['media:probe', { path: downloaded }],
      ['files:inspect', { path: join(cacheDir, '..', '..', 'bakasub.db') }],
      [
        'jobs:create',
        { kind: 'pipeline', source: inRootMkv, subtitle: { path: join(dir, 'data', 'x.srt') } }
      ]
    ]
    for (const [ch, payload] of blocked) {
      const [status, res] = await invoke(ch, payload)
      expect(status, `${ch} ${JSON.stringify(payload)}`).toBe(422)
      expect(res).toMatchObject({ ok: false, error: { code: 'INVALID_PATH' } })
    }
  })

  it('streams job progress over SSE', async () => {
    const source = join(dir, 'media', 'Show', 'bad-video.mkv')
    writeFileSync(source, 'not a video')
    const events = await fetch(`${server.url}/api/events?channels=jobs:progress`, {
      headers: { cookie }
    })
    expect(events.headers.get('content-type')).toMatch(/^text\/event-stream/)

    const [status, created] = await invoke<Job>('jobs:create', {
      kind: 'extract',
      source,
      trackIds: [0]
    })
    expect(status).toBe(200)
    if (!created.ok) throw new Error(created.error.message)
    const id = created.data.id

    const terminal = new Set(['completed', 'failed', 'cancelled'])
    const frames = await readFrames(
      events,
      (f) =>
        terminal.has((f.data as JobProgressEvent).status) && (f.data as JobProgressEvent).id === id
    )
    expect(frames.every((f) => f.event === 'jobs:progress')).toBe(true)
    const statuses = frames.map((f) => (f.data as JobProgressEvent).status)
    expect(statuses).toContain('running')
    expect(statuses.at(-1)).toBe('failed')
  })

  it('serves read-only dashboard routes under /api/v1 with x-api-key', async () => {
    const unauth = await fetch(`${server.url}/api/v1/stats`)
    expect(unauth.status).toBe(401)

    const headers = { 'x-api-key': readKey }
    const health = await fetch(`${server.url}/api/v1/health`, { headers })
    expect(health.status).toBe(200)
    expect(await health.json()).toMatchObject({
      status: 'ok',
      version: '9.9.9',
      database: 'ok',
      busy: false
    })

    const stats = await fetch(`${server.url}/api/v1/stats`, { headers })
    expect(stats.status).toBe(200)
    expect(await stats.json()).toMatchObject({
      totalJobs: 1,
      activeJobs: 0,
      queuedJobs: 0,
      failedJobs: 1,
      cacheHitRate: 0,
      totalCostUsd: 0
    })

    const jobsRes = await fetch(`${server.url}/api/v1/jobs?limit=5&offset=0`, { headers })
    expect(jobsRes.status).toBe(200)
    const jobsPage = (await jobsRes.json()) as {
      total: number
      items: { source: string; status: string; errorCode: string | null }[]
    }
    expect(jobsPage.total).toBe(1)
    expect(jobsPage.items[0]).toMatchObject({
      source: 'bad-video.mkv',
      status: 'failed',
      errorCode: 'SIDECAR_MISSING'
    })
    expect(JSON.stringify(jobsPage)).not.toContain(dir)
  })

  it('logs JSON lines to stdout and the log file, through the shared logger', async () => {
    const parsed = lines.map((l) => JSON.parse(l) as { scope: string; msg: string })
    expect(parsed.some((e) => e.msg.startsWith('listening on http://127.0.0.1:'))).toBe(true)
    const file = readFileSync(join(dir, 'data', 'logs', 'main.log'), 'utf8')
    expect(file).toContain('"msg":"database ready at')
    // The master key never reaches a log line.
    expect(lines.join('')).not.toContain(masterKey())
  })

  it('keeps the access settings and the session after a restart', async () => {
    await server.close()
    const rebootLines: string[] = []
    server = await bootServer({
      config: {
        paths: serverPaths(join(dir, 'data'), join(dir, 'config'), resolve('drizzle')),
        host: '127.0.0.1',
        port: 0,
        trustProxy: [],
        allowedHosts: [],
        logLevel: 'info',
        mediaDirs: [join(dir, 'media')],
        webDir: join(dir, 'web')
      },
      version: '9.9.9',
      env: {
        PATH: join(dir, 'empty')
      },
      stdout: (line) => void rebootLines.push(line)
    })
    expect(rebootLines.join('')).toContain('web access: forms')
    const [status] = await invoke('jobs:list')
    expect(status).toBe(200)
    const login = await fetch(`${server.url}/api/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ username: 'admin', password: 'password123' })
    })
    expect(login.status).toBe(200)
  })
})
