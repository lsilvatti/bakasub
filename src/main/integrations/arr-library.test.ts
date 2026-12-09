import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationConfig } from '../../shared/ipc-contract'
import { createEventBus } from '../events/event-bus'
import {
  ARR_COVERAGE_TTL_MS,
  ARR_FATAL_ERROR_HOLD_MS,
  isFatalArrError,
  RadarrLibraryService,
  SonarrLibraryService,
  subscribeLibraryJobInvalidation
} from './arr-library'
import { RadarrClient } from './radarr-client'
import { SonarrClient } from './sonarr-client'

const activeServers: Array<{ close: () => Promise<void> }> = []
const activeServices: Array<{ dispose: () => void }> = []

afterEach(async () => {
  while (activeServices.length > 0) {
    activeServices.pop()!.dispose()
  }
  while (activeServers.length > 0) {
    await activeServers.pop()!.close()
  }
})

async function startTrackedArrServer(
  handler: (req: IncomingMessage, res: ServerResponse) => Promise<void> | void
): Promise<{
  url: string
  getMaxConcurrent: () => number
  getRequestCount: () => number
  requests: string[]
  close: () => Promise<void>
}> {
  let open = 0
  let maxOpen = 0
  let total = 0
  const requests: string[] = []

  const server = createServer((req, res) => {
    open++
    total++
    if (open > maxOpen) maxOpen = open
    requests.push(`${req.method ?? 'GET'} ${req.url ?? '/'}`)

    let decremented = false
    const release = (): void => {
      if (!decremented) {
        decremented = true
        open--
      }
    }
    res.once('finish', release)
    res.once('close', release)

    void Promise.resolve(handler(req, res)).catch((err) => {
      if (!res.writableEnded) {
        res.writeHead(500)
        res.end(String(err))
      }
    })
  })

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    getMaxConcurrent: () => maxOpen,
    getRequestCount: () => total,
    requests,
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

function makeConfig(url: string, enabled = true): IntegrationConfig {
  return { enabled, url, pathMappings: [] }
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))

async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 5000
): Promise<void> {
  const deadline = Date.now() + timeoutMs
  while (!(await predicate())) {
    if (Date.now() >= deadline) {
      throw new Error('Timed out waiting for condition')
    }
    await sleep(10)
  }
}

describe('SonarrLibraryService', () => {
  it('defaults coverage TTL to 6 hours', () => {
    expect(ARR_COVERAGE_TTL_MS).toBe(6 * 60 * 60 * 1000)
  })

  it('never exceeds 4 concurrent HTTP connections to Sonarr across 300 series', async () => {
    const seriesCount = 300
    const allSeries = Array.from({ length: seriesCount }, (_, i) => ({
      id: i + 1,
      title: `Series ${i + 1}`,
      year: 2020,
      path: `/tv/Series ${i + 1}`,
      status: 'continuing',
      originalLanguage: { name: 'Japanese' }
    }))

    const server = await startTrackedArrServer(async (req, res) => {
      // Delay asynchronously so unthrottled concurrency would immediately spike well above 4.
      await sleep(3)
      res.writeHead(200, { 'content-type': 'application/json' })
      if (req.url === '/api/v3/series') {
        res.end(JSON.stringify(allSeries))
        return
      }
      const epMatch = /^\/api\/v3\/episode\?seriesId=(\d+)$/.exec(req.url ?? '')
      if (epMatch) {
        const sid = Number(epMatch[1])
        res.end(
          JSON.stringify([
            {
              id: sid * 10 + 1,
              seriesId: sid,
              episodeFileId: sid * 100 + 1,
              seasonNumber: 1,
              episodeNumber: 1,
              title: 'Ep 1',
              hasFile: true
            }
          ])
        )
        return
      }
      const fileMatch = /^\/api\/v3\/episodefile\?seriesId=(\d+)$/.exec(req.url ?? '')
      if (fileMatch) {
        const sid = Number(fileMatch[1])
        res.end(
          JSON.stringify([
            {
              id: sid * 100 + 1,
              seriesId: sid,
              seasonNumber: 1,
              path: `/tv/Series ${sid}/ep1.mkv`,
              mediaInfo: { subtitles: sid % 2 === 0 ? 'por' : 'eng', audioLanguages: 'jpn' }
            }
          ])
        )
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    const config = makeConfig(server.url)
    const client = new SonarrClient({
      getConfig: async () => config,
      getApiKey: async () => 'sonarr_300_test_key'
    })
    const events = createEventBus()
    const updatedBatches: number[][] = []
    events.subscribe((e) => {
      if (e.channel === 'library:coverage-updated' && !e.payload.invalidated) {
        updatedBatches.push(e.payload.ids)
      }
    })

    const service = new SonarrLibraryService({
      sonarr: client,
      getConfig: async () => config,
      hasApiKey: async () => true,
      getDefaultTargetLang: async () => 'pt-BR',
      events,
      readdir: async () => ['ep1.mkv'],
      eventBatchMs: 5
    })
    activeServices.push(service)

    const initial = await service.listSeries()
    expect(initial.items).toHaveLength(300)
    expect(initial.items.some((s) => s.coverage.state === 'pending')).toBe(true)

    // Concurrently trigger a detail lookup while 300 background series are processing.
    const detail = await service.getSeriesDetail({ seriesId: 299 })
    expect(detail.series.id).toBe(299)

    await waitUntil(() => {
      // Poll synchronously via service internals isn't needed; wait for all 300 via listSeries
      return updatedBatches.flat().length >= 300
    }, 10_000)

    const done = await service.listSeries()
    expect(done.pendingCount).toBe(0)
    expect(done.computing).toBe(false)
    expect(done.items.find((s) => s.id === 2)!.coverage).toEqual({
      state: 'ready',
      covered: 1,
      total: 1,
      missingFiles: 0,
      warningsCount: 0
    })
    expect(done.items.find((s) => s.id === 1)!.coverage).toEqual({
      state: 'ready',
      covered: 0,
      total: 1,
      missingFiles: 0,
      warningsCount: 0
    })

    // Critical assertion: never more than 4 simultaneous open HTTP connections to Sonarr!
    expect(server.getMaxConcurrent()).toBeLessThanOrEqual(4)
    expect(server.getMaxConcurrent()).toBeGreaterThan(1)
  })

  it('jumps visible items requested by the UI ahead of the background queue', async () => {
    const completionOrder: number[] = []
    const seriesCount = 40
    const allSeries = Array.from({ length: seriesCount }, (_, i) => ({
      id: i + 1,
      title: `Show ${i + 1}`,
      year: 2022,
      path: `/tv/Show ${i + 1}`
    }))

    const server = await startTrackedArrServer(async (req, res) => {
      await sleep(8)
      res.writeHead(200, { 'content-type': 'application/json' })
      if (req.url === '/api/v3/series') {
        res.end(JSON.stringify(allSeries))
        return
      }
      const epMatch = /^\/api\/v3\/episode\?seriesId=(\d+)$/.exec(req.url ?? '')
      if (epMatch) {
        const sid = Number(epMatch[1])
        res.end(
          JSON.stringify([
            {
              id: sid * 10,
              seriesId: sid,
              episodeFileId: sid * 100,
              seasonNumber: 1,
              episodeNumber: 1,
              title: 'Ep 1',
              hasFile: true
            }
          ])
        )
        return
      }
      const fileMatch = /^\/api\/v3\/episodefile\?seriesId=(\d+)$/.exec(req.url ?? '')
      if (fileMatch) {
        const sid = Number(fileMatch[1])
        completionOrder.push(sid)
        res.end(
          JSON.stringify([
            {
              id: sid * 100,
              seriesId: sid,
              seasonNumber: 1,
              path: `/tv/Show ${sid}/ep1.mkv`,
              mediaInfo: { subtitles: 'por' }
            }
          ])
        )
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    const config = makeConfig(server.url)
    const client = new SonarrClient({
      getConfig: async () => config,
      getApiKey: async () => 'sonarr_priority_key'
    })
    const service = new SonarrLibraryService({
      sonarr: client,
      getConfig: async () => config,
      hasApiKey: async () => true,
      getDefaultTargetLang: async () => 'pt-BR',
      readdir: async () => ['ep1.mkv']
    })
    activeServices.push(service)

    // Start background computation at row 1, then immediately prioritize visible rows 38, 39, 40.
    await service.listSeries()
    await service.prioritize([38, 39, 40])

    await waitUntil(
      () =>
        completionOrder.includes(38) && completionOrder.includes(39) && completionOrder.includes(40)
    )

    // Visible items 38, 39, 40 must finish well before the tail of the background queue.
    const pos38 = completionOrder.indexOf(38)
    const pos39 = completionOrder.indexOf(39)
    const pos40 = completionOrder.indexOf(40)
    expect(Math.max(pos38, pos39, pos40)).toBeLessThan(15)
  })

  it('computes X/Y excluding missing-hasFile episodes, excludes forced subtitles, counts BakaSub tracks, and does 4 readdir for 100 episodes in 4 folders', async () => {
    const episodes = Array.from({ length: 100 }, (_, i) => {
      const season = Math.floor(i / 25) + 1
      const episode = (i % 25) + 1
      return {
        id: i + 1,
        seriesId: 12,
        episodeFileId: i + 1001,
        seasonNumber: season,
        episodeNumber: episode,
        title: `Episode ${i + 1}`,
        hasFile: true
      }
    })
    // Add 2 episodes without files: must NOT count in X or Y or detail.episodes.
    episodes.push(
      {
        id: 201,
        seriesId: 12,
        episodeFileId: 0,
        seasonNumber: 5,
        episodeNumber: 1,
        title: 'Unaired 1',
        hasFile: false
      },
      {
        id: 202,
        seriesId: 12,
        episodeFileId: 0,
        seasonNumber: 5,
        episodeNumber: 2,
        title: 'Unaired 2',
        hasFile: false
      }
    )

    const episodeFiles = Array.from({ length: 100 }, (_, i) => {
      const season = Math.floor(i / 25) + 1
      const ep = `S0${season}E${String((i % 25) + 1).padStart(2, '0')}`
      return {
        id: i + 1001,
        seriesId: 12,
        seasonNumber: season,
        path: `/mnt/nas/Show/Season 0${season}/Show.${ep}.mkv`,
        // Episode 0 has embedded pt-BR (BakaSub track); Episode 1 has only forced external; Episode 2 has non-forced external; Episode 3 has missing file.
        mediaInfo: {
          subtitles: i === 0 ? 'Portuguese (Brazil)' : 'eng',
          audioLanguages: 'jpn'
        }
      }
    })

    const readdir = vi.fn(async (dir: string) => {
      const m = /Season 0(\d)$/.exec(dir)
      if (!m) {
        const err = new Error('ENOENT') as NodeJS.ErrnoException
        err.code = 'ENOENT'
        throw err
      }
      const s = Number(m[1])
      const entries: string[] = []
      for (let e = 1; e <= 25; e++) {
        const idx = (s - 1) * 25 + (e - 1)
        const ep = `S0${s}E${String(e).padStart(2, '0')}`
        if (idx !== 3) {
          entries.push(`Show.${ep}.mkv`)
        }
        if (idx === 1) {
          // Forced subtitle in target language must NOT cover!
          entries.push(`Show.${ep}.pt-BR.forced.srt`)
        }
        if (idx === 2) {
          // Non-forced external subtitle DOES cover!
          entries.push(`Show.${ep}.pt-BR.ass`)
        }
      }
      return entries
    })

    const server = await startTrackedArrServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      if (req.url === '/api/v3/series') {
        res.end(
          JSON.stringify([
            { id: 12, title: 'Frieren', year: 2023, path: '/mnt/nas/Show', status: 'continuing' }
          ])
        )
        return
      }
      if (req.url === '/api/v3/episode?seriesId=12') {
        res.end(JSON.stringify(episodes))
        return
      }
      if (req.url === '/api/v3/episodefile?seriesId=12') {
        res.end(JSON.stringify(episodeFiles))
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    const config = makeConfig(server.url)
    const client = new SonarrClient({
      getConfig: async () => config,
      getApiKey: async () => 'sonarr_100ep_key'
    })
    const service = new SonarrLibraryService({
      sonarr: client,
      getConfig: async () => config,
      hasApiKey: async () => true,
      getDefaultTargetLang: async () => 'pt-BR',
      readdir
    })
    activeServices.push(service)

    const detail = await service.getSeriesDetail({ seriesId: 12 })

    expect(readdir).toHaveBeenCalledTimes(4)
    expect(detail.episodes).toHaveLength(100)
    expect(detail.coverage).toEqual({
      covered: 2, // idx 0 (embedded pt-BR) + idx 2 (external pt-BR.ass); idx 1 forced does NOT count!
      total: 100, // 2 episodes with hasFile=false excluded
      missingFiles: 1, // idx 3 missing on disk
      warningsCount: 0
    })
    expect(detail.episodes[0].covered).toBe(true)
    expect(detail.episodes[1].covered).toBe(false)
    expect(detail.episodes[1].subtitles).toContainEqual(
      expect.objectContaining({
        source: 'external',
        language: 'pt-BR',
        forced: true,
        format: 'srt'
      })
    )
    expect(detail.episodes[2].covered).toBe(true)
    expect(detail.episodes[3].fileMissing).toBe(true)
  })

  it('caches coverage in memory for 6 hours and invalidates on rescan hook, job completion, or refresh', async () => {
    let nowMs = 1_000_000
    let hasSub = false

    const server = await startTrackedArrServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      if (req.url === '/api/v3/series') {
        res.end(JSON.stringify([{ id: 12, title: 'Show', year: 2024, path: '/tv/Show' }]))
        return
      }
      if (req.url === '/api/v3/episode?seriesId=12') {
        res.end(
          JSON.stringify([
            {
              id: 1,
              seriesId: 12,
              episodeFileId: 10,
              seasonNumber: 1,
              episodeNumber: 1,
              title: 'Ep 1',
              hasFile: true
            }
          ])
        )
        return
      }
      if (req.url === '/api/v3/episodefile?seriesId=12') {
        res.end(
          JSON.stringify([
            {
              id: 10,
              seriesId: 12,
              seasonNumber: 1,
              path: '/tv/Show/ep1.mkv',
              mediaInfo: { subtitles: hasSub ? 'por' : 'eng' }
            }
          ])
        )
        return
      }
      if (req.url === '/api/v3/command' && req.method === 'POST') {
        res.end(JSON.stringify({ id: 99 }))
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    const config = makeConfig(server.url)
    const client = new SonarrClient({
      getConfig: async () => config,
      getApiKey: async () => 'sonarr_ttl_key',
      cacheTtlMs: 60_000,
      now: () => nowMs
    })
    const events = createEventBus()
    const service = new SonarrLibraryService({
      sonarr: client,
      getConfig: async () => config,
      hasApiKey: async () => true,
      getDefaultTargetLang: async () => 'pt-BR',
      events,
      readdir: async () => ['ep1.mkv'],
      now: () => nowMs
    })
    activeServices.push(service)

    client.onInvalidate((sid) => {
      if (sid === undefined) service.invalidateAll()
      else service.invalidateSeries(sid)
    })

    const unsubJob = subscribeLibraryJobInvalidation({
      events,
      getJob: async () => ({
        id: 'job-1',
        result: { outputs: ['/tv/Show/ep1.pt-BR.srt'], warnings: [] }
      }),
      sonarrLibrary: service,
      radarrLibrary: { invalidateByPaths: () => [] }
    })

    try {
      expect((await service.getSeriesDetail({ seriesId: 12 })).coverage.covered).toBe(0)
      const countAfterFirst = server.getRequestCount()

      // Still cached 5h59m later (even after SonarrClient 60s cache expired).
      hasSub = true
      nowMs += 6 * 60 * 60 * 1000 - 1000
      expect((await service.getSeriesDetail({ seriesId: 12 })).coverage.covered).toBe(0)
      expect(server.getRequestCount()).toBe(countAfterFirst)

      // Job completion event invalidates series 12 immediately.
      events.emit('jobs:progress', {
        id: 'job-1',
        status: 'completed',
        progress: { step: null }
      })
      await sleep(15)
      expect((await service.getSeriesDetail({ seriesId: 12 })).coverage.covered).toBe(1)

      // Rescan hook invalidates series 12 again.
      hasSub = false
      await client.rescanSeries(12)
      expect((await service.getSeriesDetail({ seriesId: 12 })).coverage.covered).toBe(0)

      // 6h TTL expiry refreshes from Sonarr.
      hasSub = true
      nowMs += 6 * 60 * 60 * 1000
      expect((await service.getSeriesDetail({ seriesId: 12 })).coverage.covered).toBe(1)

      // Explicit refresh clears everything.
      hasSub = false
      expect(
        (await service.getSeriesDetail({ seriesId: 12, refresh: true })).coverage.covered
      ).toBe(0)
    } finally {
      unsubJob()
    }
  })

  it('skips warmup when disabled or unconfigured and runs when enabled', async () => {
    const server = await startTrackedArrServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      if (req.url === '/api/v3/series') {
        res.end(JSON.stringify([{ id: 1, title: 'S', year: 2024, path: '/tv/S' }]))
        return
      }
      if (req.url === '/api/v3/episode?seriesId=1') {
        res.end(
          JSON.stringify([
            {
              id: 1,
              seriesId: 1,
              episodeFileId: 1,
              seasonNumber: 1,
              episodeNumber: 1,
              title: 'E',
              hasFile: true
            }
          ])
        )
        return
      }
      if (req.url === '/api/v3/episodefile?seriesId=1') {
        res.end(
          JSON.stringify([
            {
              id: 1,
              seriesId: 1,
              seasonNumber: 1,
              path: '/tv/S/e.mkv',
              mediaInfo: { subtitles: 'por' }
            }
          ])
        )
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    let enabled = false
    const client = new SonarrClient({
      getConfig: async () => makeConfig(server.url, enabled),
      getApiKey: async () => 'key'
    })
    const service = new SonarrLibraryService({
      sonarr: client,
      getConfig: async () => makeConfig(server.url, enabled),
      hasApiKey: async () => true,
      getDefaultTargetLang: async () => 'pt-BR',
      readdir: async () => ['e.mkv']
    })
    activeServices.push(service)

    await service.warmup()
    expect(server.getRequestCount()).toBe(0)

    enabled = true
    await service.warmup()
    await waitUntil(() => server.getRequestCount() >= 3)
    const list = await service.listSeries()
    await waitUntil(async () => {
      const latest = await service.listSeries()
      return latest.pendingCount === 0
    })
    expect((await service.listSeries()).items[0].coverage).toEqual({
      state: 'ready',
      covered: 1,
      total: 1,
      missingFiles: 0,
      warningsCount: 0
    })
    expect(list.targetLang).toBe('pt-BR')
  })

  it.each([401, 403])(
    'stops the coverage worker on %i, drops the cached series list and replays the error',
    async (status) => {
      const allSeries = Array.from({ length: 20 }, (_, i) => ({
        id: i + 1,
        title: `Show ${i + 1}`,
        year: 2021,
        path: `/tv/Show ${i + 1}`
      }))
      let episodeCalls = 0
      const server = await startTrackedArrServer(async (req, res) => {
        await sleep(2)
        if (req.url === '/api/v3/series') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify(allSeries))
          return
        }
        if (req.url?.startsWith('/api/v3/episode')) episodeCalls++
        // The key was revoked after the series list was cached.
        res.writeHead(status)
        res.end()
      })
      activeServers.push(server)

      let nowMs = 1_000_000
      const config = makeConfig(server.url)
      const client = new SonarrClient({
        getConfig: async () => config,
        getApiKey: async () => 'revoked_key'
      })
      const events = createEventBus()
      const invalidations: number[][] = []
      events.subscribe((e) => {
        if (e.channel === 'library:coverage-updated' && e.payload.invalidated) {
          invalidations.push(e.payload.ids)
        }
      })
      const service = new SonarrLibraryService({
        sonarr: client,
        getConfig: async () => config,
        hasApiKey: async () => true,
        getDefaultTargetLang: async () => 'pt-BR',
        events,
        readdir: async () => [],
        now: () => nowMs,
        log: { warn: () => undefined }
      })
      activeServices.push(service)
      // Same wiring as create-app-core: a client-wide invalidate resets the library service.
      const unsub = client.onInvalidate((id) => {
        if (id === undefined) service.invalidateAll()
      })

      const first = await service.listSeries()
      expect(first.items).toHaveLength(20)
      expect(first.items.every((s) => s.coverage.state === 'pending')).toBe(true)

      await waitUntil(() => invalidations.length > 0)
      expect(invalidations).toEqual([[]])
      await sleep(30)
      // The loop stopped instead of walking the whole library.
      expect(episodeCalls).toBeLessThanOrEqual(4)
      const seriesRequests = (): number =>
        server.requests.filter((r) => r.endsWith('/api/v3/series')).length
      expect(seriesRequests()).toBe(1)

      // The renderer refetches on `invalidated`: it gets the auth error, not a pending list.
      await expect(service.listSeries()).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
      expect(seriesRequests()).toBe(1)
      expect(episodeCalls).toBeLessThanOrEqual(4)

      // After the hold, the dropped cache forces a real request to Sonarr again.
      nowMs += ARR_FATAL_ERROR_HOLD_MS
      const again = await service.listSeries()
      expect(again.items).toHaveLength(20)
      expect(seriesRequests()).toBe(2)

      unsub()
    }
  )

  it('clears a held fatal error on an explicit refresh', async () => {
    let reject = true
    const server = await startTrackedArrServer(async (req, res) => {
      if (req.url === '/api/v3/series') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify([{ id: 1, title: 'Show', year: 2021, path: '/tv/Show' }]))
        return
      }
      if (reject) {
        res.writeHead(401)
        res.end()
        return
      }
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end('[]')
    })
    activeServers.push(server)

    const config = makeConfig(server.url)
    const client = new SonarrClient({
      getConfig: async () => config,
      getApiKey: async () => 'key'
    })
    const events = createEventBus()
    let invalidated = 0
    events.subscribe((e) => {
      if (e.channel === 'library:coverage-updated' && e.payload.invalidated) invalidated++
    })
    // No onInvalidate wiring: the service must invalidate itself.
    const service = new SonarrLibraryService({
      sonarr: client,
      getConfig: async () => config,
      hasApiKey: async () => true,
      getDefaultTargetLang: async () => 'pt-BR',
      events,
      readdir: async () => [],
      log: { warn: () => undefined }
    })
    activeServices.push(service)

    await service.listSeries()
    await waitUntil(() => invalidated > 0)
    await expect(service.listSeries()).rejects.toMatchObject({ code: 'UNAUTHORIZED' })

    reject = false
    const refreshed = await service.listSeries({ refresh: true })
    expect(refreshed.items).toHaveLength(1)
    await waitUntil(async () => (await service.listSeries()).pendingCount === 0)
  })
})

describe('isFatalArrError', () => {
  it('treats auth, disabled, unconfigured and unsupported version as fatal', () => {
    for (const code of ['UNAUTHORIZED', 'DISABLED', 'UNCONFIGURED', 'UNSUPPORTED_VERSION']) {
      expect(isFatalArrError({ code })).toBe(true)
    }
  })

  it('keeps per-series failures non-fatal', () => {
    for (const code of ['UNREACHABLE', 'TIMEOUT', 'HTTP_404', 'HTTP_500', 'CANCELLED']) {
      expect(isFatalArrError({ code })).toBe(false)
    }
    expect(isFatalArrError(new Error('boom'))).toBe(false)
    expect(isFatalArrError(null)).toBe(false)
  })
})

describe('RadarrLibraryService', () => {
  it('refreshes one movie detail without clearing other coverage or aborting the warmup', async () => {
    let akiraFile = 'Akira.mkv'
    const rawMovie = (id: number, dir: string, file: string): Record<string, unknown> => ({
      id,
      title: dir,
      year: 2000,
      path: `/movies/${dir}`,
      hasFile: true,
      movieFile: { id: id * 10, path: `/movies/${dir}/${file}`, mediaInfo: { subtitles: '' } }
    })
    const server = await startTrackedArrServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      if (req.url === '/api/v3/movie') {
        res.end(
          JSON.stringify([
            rawMovie(77, 'Akira', akiraFile),
            rawMovie(88, 'Spirited', 'Spirited.mkv'),
            rawMovie(99, 'Slow', 'Slow.mkv')
          ])
        )
        return
      }
      if (req.url === '/api/v3/movie/77') {
        res.end(JSON.stringify(rawMovie(77, 'Akira', akiraFile)))
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    const config = makeConfig(server.url)
    const client = new RadarrClient({
      getConfig: async () => config,
      getApiKey: async () => 'radarr_refresh_key'
    })
    const invalidateSpy = vi.spyOn(client, 'invalidate')

    let releaseSlow!: () => void
    const slowGate = new Promise<void>((resolve) => (releaseSlow = resolve))
    const readdirCalls = new Map<string, number>()
    const readdir = vi.fn(async (dir: string) => {
      readdirCalls.set(dir, (readdirCalls.get(dir) ?? 0) + 1)
      if (dir === '/movies/Akira') return [akiraFile, akiraFile.replace('.mkv', '.pt-BR.srt')]
      if (dir === '/movies/Spirited') return ['Spirited.mkv']
      if (dir === '/movies/Slow') {
        await slowGate
        return ['Slow.mkv', 'Slow.pt-BR.srt']
      }
      return []
    })

    const service = new RadarrLibraryService({
      radarr: client,
      getConfig: async () => config,
      hasApiKey: async () => true,
      getDefaultTargetLang: async () => 'pt-BR',
      readdir
    })
    activeServices.push(service)

    await service.listMovies()
    await waitUntil(() => readdirCalls.has('/movies/Akira') && readdirCalls.has('/movies/Spirited'))
    await waitUntil(async () => (await service.listMovies()).pendingCount === 1)
    expect(readdirCalls.get('/movies/Slow')).toBe(1)

    // Radarr reports a new file for Akira; refresh only that movie while Slow is still scanning.
    akiraFile = 'Akira.v2.mkv'
    const detail = await service.getMovieDetail({ movieId: 77, refresh: true })
    expect(detail.movie.filePath).toBe('/movies/Akira/Akira.v2.mkv')
    expect(detail.coverage).toMatchObject({ state: 'ready', covered: true })
    expect(invalidateSpy).not.toHaveBeenCalled()
    expect(server.requests.filter((r) => r === 'GET /api/v3/movie')).toHaveLength(1)
    expect(server.requests).toContain('GET /api/v3/movie/77')

    // The warmup scan started before the refresh still lands in the cache.
    releaseSlow()
    await waitUntil(async () => (await service.listMovies()).pendingCount === 0)
    expect(readdirCalls.get('/movies/Slow')).toBe(1)
    expect(readdirCalls.get('/movies/Spirited')).toBe(1)
    expect(readdirCalls.get('/movies/Akira')).toBe(2)

    // The list cache picked up the refreshed movie and the others kept their coverage.
    const list = await service.listMovies()
    expect(list.items.map((m) => [m.id, m.filePath, m.coverage.state])).toEqual([
      [77, '/movies/Akira/Akira.v2.mkv', 'ready'],
      [88, '/movies/Spirited/Spirited.mkv', 'ready'],
      [99, '/movies/Slow/Slow.mkv', 'ready']
    ])
    expect(server.requests.filter((r) => r === 'GET /api/v3/movie')).toHaveLength(1)
  })

  it('discovers embedded and external subtitles, ignores forced-only embedded/external, handles missing and EACCES folders', async () => {
    const moviesPayload = [
      {
        id: 77,
        title: 'Akira',
        year: 1988,
        path: '/movies/Akira',
        hasFile: true,
        movieFile: {
          id: 301,
          path: '/movies/Akira/Akira.mkv',
          mediaInfo: {
            subtitles: 'eng/por',
            // Portuguese is forced-only in subtitleStreams -> must NOT cover pt-BR!
            subtitleStreams: [
              { language: 'eng', forced: false, hearingImpaired: false },
              { language: 'por', forced: true, hearingImpaired: false }
            ]
          }
        }
      },
      {
        id: 88,
        title: 'Spirited Away',
        year: 2001,
        path: '/movies/Spirited',
        hasFile: true,
        movieFile: {
          id: 302,
          path: '/movies/Spirited/Spirited.mkv',
          mediaInfo: { subtitles: 'eng' }
        }
      },
      {
        id: 99,
        title: 'Restricted Film',
        year: 2023,
        path: '/restricted/Film',
        hasFile: true,
        movieFile: {
          id: 303,
          path: '/restricted/Film/Film.mkv',
          mediaInfo: { subtitles: 'eng' }
        }
      },
      {
        id: 100,
        title: 'No File Yet',
        year: 2026,
        path: '/movies/Future',
        hasFile: false,
        movieFile: null
      }
    ]

    const server = await startTrackedArrServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      if (req.url === '/api/v3/movie') {
        res.end(JSON.stringify(moviesPayload))
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    const config = makeConfig(server.url)
    const client = new RadarrClient({
      getConfig: async () => config,
      getApiKey: async () => 'radarr_test_key'
    })
    const warn = vi.fn()
    const readdir = vi.fn(async (dir: string) => {
      if (dir === '/movies/Akira') {
        return ['Akira.mkv', 'Akira.pt-BR.forced.srt']
      }
      if (dir === '/movies/Spirited') {
        return ['Spirited.mkv', 'Spirited.pt-BR.ass']
      }
      if (dir === '/restricted/Film') {
        const err = new Error('EACCES') as NodeJS.ErrnoException
        err.code = 'EACCES'
        throw err
      }
      const err = new Error('ENOENT') as NodeJS.ErrnoException
      err.code = 'ENOENT'
      throw err
    })

    const service = new RadarrLibraryService({
      radarr: client,
      getConfig: async () => config,
      hasApiKey: async () => true,
      getDefaultTargetLang: async () => 'pt-BR',
      readdir,
      log: { warn }
    })
    activeServices.push(service)

    const initial = await service.listMovies({ visibleIds: [88] })
    expect(initial.items).toHaveLength(4)
    expect(initial.items[3].coverage).toEqual({ state: 'no-file' })

    await waitUntil(async () => (await service.listMovies()).pendingCount === 0)

    const akira = await service.getMovieDetail({ movieId: 77 })
    expect(akira.coverage).toEqual({
      state: 'ready',
      covered: false, // both embedded `por` and external `pt-BR.forced.srt` are forced!
      fileMissing: false,
      warnings: [],
      subtitles: [
        { source: 'embedded', language: 'en', forced: false, sdh: false },
        { source: 'embedded', language: 'pt', forced: true, sdh: false },
        {
          source: 'external',
          language: 'pt-BR',
          forced: true,
          sdh: false,
          format: 'srt',
          path: '/movies/Akira/Akira.pt-BR.forced.srt'
        }
      ]
    })

    const spirited = await service.getMovieDetail({ movieId: 88 })
    expect(spirited.coverage).toMatchObject({
      state: 'ready',
      covered: true,
      fileMissing: false
    })

    const restricted = await service.getMovieDetail({ movieId: 99 })
    expect(restricted.coverage).toEqual({
      state: 'ready',
      covered: false,
      fileMissing: false,
      warnings: [{ code: 'folder-unreadable', path: '/restricted/Film' }],
      subtitles: [{ source: 'embedded', language: 'en', forced: false, sdh: false }]
    })
    expect(warn).toHaveBeenCalled()
  })

  it('resolves per-item targetLang from integration defaultTargetLang and tagTargetLangs rules', async () => {
    const server = await startTrackedArrServer((req, res) => {
      res.writeHead(200, { 'content-type': 'application/json' })
      if (req.url === '/api/v3/series') {
        res.end(
          JSON.stringify([
            { id: 1, title: 'Anime Show', path: '/tv/Anime', tags: [10] },
            { id: 2, title: 'Drama Show', path: '/tv/Drama', tags: [] }
          ])
        )
        return
      }
      if (req.url?.startsWith('/api/v3/episode?seriesId=')) {
        const sid = Number(req.url.split('=')[1])
        res.end(
          JSON.stringify([
            {
              id: sid * 10 + 1,
              seriesId: sid,
              episodeFileId: sid * 100 + 1,
              seasonNumber: 1,
              episodeNumber: 1,
              title: 'Ep 1',
              hasFile: true
            }
          ])
        )
        return
      }
      if (req.url?.startsWith('/api/v3/episodefile?seriesId=')) {
        const sid = Number(req.url.split('=')[1])
        res.end(
          JSON.stringify([
            {
              id: sid * 100 + 1,
              seriesId: sid,
              seasonNumber: 1,
              path: sid === 1 ? '/tv/Anime/ep1.mkv' : '/tv/Drama/ep1.mkv',
              mediaInfo: { subtitles: sid === 1 ? 'eng' : 'spa' }
            }
          ])
        )
        return
      }
      if (req.url === '/api/v3/movie') {
        res.end(
          JSON.stringify([
            {
              id: 50,
              title: 'Kids Film',
              path: '/movies/Kids',
              hasFile: true,
              tags: [20],
              movieFile: {
                id: 500,
                relativePath: 'Kids.mkv',
                mediaInfo: { subtitles: 'por' }
              }
            },
            {
              id: 51,
              title: 'Regular Film',
              path: '/movies/Regular',
              hasFile: true,
              tags: [],
              movieFile: {
                id: 501,
                relativePath: 'Regular.mkv',
                mediaInfo: { subtitles: 'spa' }
              }
            }
          ])
        )
        return
      }
      res.writeHead(404)
      res.end()
    })
    activeServers.push(server)

    let sonarrConfig: IntegrationConfig = {
      enabled: true,
      url: server.url,
      pathMappings: [],
      defaultTargetLang: 'es',
      tagTargetLangsEnabled: true,
      tagTargetLangs: [{ tagId: 10, tagLabel: 'anime', targetLang: 'en' }]
    }
    const sonarrClient = new SonarrClient({
      getConfig: async () => sonarrConfig,
      getApiKey: async () => 'sonarr_lang_key'
    })
    const sonarrService = new SonarrLibraryService({
      sonarr: sonarrClient,
      getConfig: async () => sonarrConfig,
      hasApiKey: async () => true,
      getDefaultTargetLang: async () => 'pt-BR',
      readdir: async () => []
    })
    activeServices.push(sonarrService)

    await sonarrService.listSeries()
    await waitUntil(async () => (await sonarrService.listSeries()).pendingCount === 0)
    const seriesList = await sonarrService.listSeries()
    expect(seriesList.targetLang).toBe('es')
    expect(seriesList.items.find((s) => s.id === 1)).toMatchObject({
      targetLang: 'en',
      coverage: { state: 'ready', covered: 1, total: 1 }
    })
    expect(seriesList.items.find((s) => s.id === 2)).toMatchObject({
      targetLang: 'es',
      coverage: { state: 'ready', covered: 1, total: 1 }
    })
    const animeDetail = await sonarrService.getSeriesDetail({ seriesId: 1 })
    expect(animeDetail.targetLang).toBe('en')
    expect(animeDetail.coverage.covered).toBe(1)

    // Turning tag overrides off falls back to Sonarr's defaultTargetLang ('es') for series 1.
    sonarrConfig = { ...sonarrConfig, tagTargetLangsEnabled: false }
    const seriesWithoutTags = await sonarrService.listSeries()
    expect(seriesWithoutTags.items.find((s) => s.id === 1)).toMatchObject({
      targetLang: 'es',
      coverage: { state: 'ready', covered: 0, total: 1 }
    })

    // Radarr movies resolve tag overrides, integration default, and global fallback.
    const radarrConfig: IntegrationConfig = {
      enabled: true,
      url: server.url,
      pathMappings: [],
      defaultTargetLang: 'es',
      tagTargetLangsEnabled: true,
      tagTargetLangs: [{ tagId: 20, tagLabel: 'kids', targetLang: 'pt-BR' }]
    }
    const radarrClient = new RadarrClient({
      getConfig: async () => radarrConfig,
      getApiKey: async () => 'radarr_lang_key'
    })
    const radarrService = new RadarrLibraryService({
      radarr: radarrClient,
      getConfig: async () => radarrConfig,
      hasApiKey: async () => true,
      getDefaultTargetLang: async () => 'fr',
      readdir: async () => []
    })
    activeServices.push(radarrService)

    await radarrService.listMovies()
    await waitUntil(async () => (await radarrService.listMovies()).pendingCount === 0)
    const moviesList = await radarrService.listMovies()
    expect(moviesList.items.find((m) => m.id === 50)).toMatchObject({
      targetLang: 'pt-BR',
      coverage: { state: 'ready', covered: true }
    })
    expect(moviesList.items.find((m) => m.id === 51)).toMatchObject({
      targetLang: 'es',
      coverage: { state: 'ready', covered: true }
    })
    const kidsDetail = await radarrService.getMovieDetail({ movieId: 50 })
    expect(kidsDetail.targetLang).toBe('pt-BR')
    expect(kidsDetail.coverage).toMatchObject({ state: 'ready', covered: true })
  })
})
