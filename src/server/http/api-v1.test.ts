import { memoryAccess } from './auth-test-support'
import type { FastifyInstance } from 'fastify'
import { sql } from 'drizzle-orm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { JobMemoryRepository } from '../../main/database/repositories/job-memory.repository'
import { JobRepository } from '../../main/database/repositories/job.repository'
import { openTestDatabase } from '../../main/database/test-db'
import { createEventBus } from '../../main/events/event-bus'
import { JobMemoryService } from '../../main/memory/job-memory.service'
import { OperationRegistry } from '../../main/operations'
import { defineOperation } from '../../main/operations/operation'
import { headlessFilePicker } from '../platform/headless-ports'
import { createApiV1Routes } from './api-v1'
import { createHttpServer } from './create-http-server'

const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
const READ_KEY = 'bsk_dashboard_test_key_123456'

let dbHandle: Awaited<ReturnType<typeof openTestDatabase>>
let jobRepo: JobRepository
let memRepo: JobMemoryRepository
let memory: JobMemoryService
let nowMs: number
let busy: boolean
let dbHealthy: boolean
let app: FastifyInstance
let bus: ReturnType<typeof createEventBus>
let statsRows: ReturnType<typeof vi.fn<() => ReturnType<JobRepository['statsRows']>>>

beforeEach(async () => {
  dbHandle = await openTestDatabase()
  nowMs = 1_700_000_000_000
  busy = false
  dbHealthy = true
  jobRepo = new JobRepository(dbHandle.db, () => nowMs)
  memRepo = new JobMemoryRepository(dbHandle.db, () => nowMs)
  memory = new JobMemoryService(memRepo, { now: () => nowMs })
  bus = createEventBus()
  statsRows = vi.fn(() => jobRepo.statsRows())

  const readRoutes = createApiV1Routes({
    version: '1.1.0',
    jobs: {
      statsRows,
      statsFingerprint: () => jobRepo.statsFingerprint(),
      listPage: (opts) => jobRepo.listPage(opts),
      isBusy: () => busy
    },
    memory,
    events: bus,
    dbPing: async () => {
      if (!dbHealthy) return false
      await dbHandle.db.get(sql`SELECT 1 AS ok`)
      return true
    },
    startedAt: nowMs - 42_500,
    now: () => nowMs
  })

  app = createHttpServer({
    operations: new OperationRegistry([defineOperation('jobs:list', { handle: () => [] })]),
    events: bus,
    version: '1.1.0',
    log,
    context: () => ({ files: headlessFilePicker }),
    auth: {
      access: memoryAccess(),
      getReadApiKey: async () => READ_KEY
    },
    readRoutes
  })
})

afterEach(async () => {
  await app.close()
  dbHandle.close()
})

describe('GET /api/v1/* read-only dashboard API', () => {
  it('enforces x-api-key auth on /api/v1/* while keeping /healthz public', async () => {
    const healthz = await app.inject({ method: 'GET', url: '/healthz' })
    expect(healthz.statusCode).toBe(200)
    expect(healthz.json()).toEqual({ status: 'ok' })

    for (const url of ['/api/v1/health', '/api/v1/stats', '/api/v1/jobs']) {
      const unauth = await app.inject({ method: 'GET', url })
      expect(unauth.statusCode).toBe(401)

      const wrong = await app.inject({
        method: 'GET',
        url,
        headers: { 'x-api-key': 'bsk_wrong_key' }
      })
      expect(wrong.statusCode).toBe(401)

      const validX = await app.inject({
        method: 'GET',
        url,
        headers: { 'x-api-key': READ_KEY }
      })
      expect(validX.statusCode).toBe(200)

      const validBearer = await app.inject({
        method: 'GET',
        url,
        headers: { authorization: `Bearer ${READ_KEY}` }
      })
      expect(validBearer.statusCode).toBe(200)
    }

    // Read-only key cannot call UI operations or write HTTP methods.
    const uiInvoke = await app.inject({
      method: 'POST',
      url: '/api/invoke/jobs:list',
      headers: { 'x-api-key': READ_KEY }
    })
    expect(uiInvoke.statusCode).toBe(403)

    const writeJobs = await app.inject({
      method: 'POST',
      url: '/api/v1/jobs',
      headers: { 'x-api-key': READ_KEY }
    })
    expect(writeJobs.statusCode).toBe(403)
  })

  it('returns flat JSON contract for GET /api/v1/health', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { 'x-api-key': READ_KEY }
    })
    expect(res.statusCode).toBe(200)
    const body = res.json()
    expect(Object.keys(body).sort()).toEqual([
      'busy',
      'database',
      'status',
      'uptimeSeconds',
      'version'
    ])
    expect(body).toEqual({
      status: 'ok',
      version: '1.1.0',
      database: 'ok',
      busy: false,
      uptimeSeconds: 42
    })

    busy = true
    dbHealthy = false
    const degraded = await app.inject({
      method: 'GET',
      url: '/api/v1/health',
      headers: { 'x-api-key': READ_KEY }
    })
    expect(degraded.statusCode).toBe(200)
    expect(degraded.json()).toEqual({
      status: 'degraded',
      version: '1.1.0',
      database: 'error',
      busy: true,
      uptimeSeconds: 42
    })
  })

  it('returns flat JSON contract and accurate aggregated metrics for GET /api/v1/stats', async () => {
    const empty = await app.inject({
      method: 'GET',
      url: '/api/v1/stats',
      headers: { 'x-api-key': READ_KEY }
    })
    expect(empty.statusCode).toBe(200)
    expect(Object.keys(empty.json()).sort()).toEqual([
      'activeJobs',
      'awaitingConfirmationJobs',
      'cacheHitRate',
      'cacheHits',
      'cacheMisses',
      'cancelledJobs',
      'completedJobs',
      'costIncomplete',
      'failedJobs',
      'interruptedJobs',
      'memoryEntries',
      'queuedJobs',
      'totalCostUsd',
      'totalJobs',
      'translatedLines'
    ])
    expect(empty.json()).toEqual({
      totalJobs: 0,
      activeJobs: 0,
      queuedJobs: 0,
      awaitingConfirmationJobs: 0,
      completedJobs: 0,
      failedJobs: 0,
      interruptedJobs: 0,
      cancelledJobs: 0,
      translatedLines: 0,
      cacheHits: 0,
      cacheMisses: 0,
      cacheHitRate: 0,
      memoryEntries: 0,
      totalCostUsd: 0,
      costIncomplete: false
    })

    await memRepo.upsertMany(
      { targetLang: 'pt-BR', model: 'm1', promptHash: 'p1', mediaScope: '' },
      [
        { contextHash: 'h1', sourceText: 'Hi', translatedText: 'Oi' },
        { contextHash: 'h2', sourceText: 'Bye', translatedText: 'Tchau' }
      ]
    )

    // 1) completed (30 hits, 10 misses => 40 lines, 0.012 USD)
    await jobRepo.insert({
      id: 'j1',
      kind: 'pipeline',
      spec: { source: '/a/1.mkv' },
      status: 'completed'
    })
    await jobRepo.update('j1', {
      result: {
        outputs: ['/out/1.mkv'],
        warnings: [],
        cache: { hits: 30, misses: 10 },
        usage: {
          requests: 1,
          promptTokens: 100,
          completionTokens: 50,
          cachedTokens: 0,
          cost: 0.012,
          costIncomplete: false
        }
      }
    })

    // 2) completed-with-warnings (2 failedLines remain, lineRetry cost added)
    await jobRepo.insert({
      id: 'j2',
      kind: 'translate',
      spec: { source: '/a/2.srt' },
      status: 'completed-with-warnings'
    })
    await jobRepo.update('j2', {
      result: {
        outputs: ['/out/2.srt'],
        warnings: [],
        cache: { hits: 10, misses: 10 },
        failedLines: [
          { cueId: 1, reason: 'UNTRANSLATED_VALIDATION_FAILED' },
          { cueId: 2, reason: 'UNTRANSLATED_VALIDATION_FAILED' }
        ],
        usage: {
          requests: 1,
          promptTokens: 80,
          completionTokens: 40,
          cachedTokens: 0,
          cost: 0.01,
          costIncomplete: false
        },
        lineRetry: {
          lines: 4,
          translated: 2,
          usage: {
            requests: 1,
            promptTokens: 20,
            completionTokens: 10,
            cachedTokens: 0,
            cost: 0.003,
            costIncomplete: true
          }
        }
      }
    })

    // 3) completed with cache.skipped = true (should still count translatedLines, not dilute cacheHitRate)
    await jobRepo.insert({
      id: 'j3',
      kind: 'translate',
      spec: { source: '/a/3.srt' },
      status: 'completed'
    })
    await jobRepo.update('j3', {
      result: {
        outputs: [],
        warnings: [],
        cache: { hits: 0, misses: 50, skipped: true },
        usage: {
          requests: 2,
          promptTokens: 200,
          completionTokens: 100,
          cachedTokens: 0,
          cost: 0.02,
          costIncomplete: false
        }
      }
    })

    // 4) running job with partial progress
    await jobRepo.insert({
      id: 'j4',
      kind: 'pipeline',
      spec: { source: '/a/4.mkv' },
      status: 'running'
    })
    await jobRepo.update('j4', {
      progress: {
        step: 'translate',
        translation: { done: 15, total: 60, cached: 5 },
        cost: 0.005
      }
    })

    // 5..8) queued, awaiting-confirmation, failed, interrupted, cancelled
    await jobRepo.insert({
      id: 'j5',
      kind: 'extract',
      spec: { source: '/a/5.mkv' },
      status: 'queued'
    })
    await jobRepo.insert({
      id: 'j6',
      kind: 'translate',
      spec: { source: '/a/6.srt' },
      status: 'awaiting-confirmation'
    })
    await jobRepo.insert({
      id: 'j7',
      kind: 'translate',
      spec: { source: '/a/7.srt' },
      status: 'failed'
    })
    await jobRepo.insert({
      id: 'j8',
      kind: 'mux',
      spec: { source: '/a/8.mkv' },
      status: 'interrupted'
    })
    await jobRepo.insert({
      id: 'j9',
      kind: 'extract',
      spec: { source: '/a/9.mkv' },
      status: 'cancelled'
    })

    const res = await app.inject({
      method: 'GET',
      url: '/api/v1/stats',
      headers: { 'x-api-key': READ_KEY }
    })
    expect(res.statusCode).toBe(200)
    // Cache hits: 30 + 10 = 40; misses: 10 + 10 = 20 => 40/60 = 66.7%
    // Translated lines: 40 (j1) + (20 - 2 = 18) (j2) + 50 (j3) + 15 (j4) = 123
    // Cost: 0.012 + (0.01 + 0.003) + 0.02 + 0.005 = 0.05
    expect(res.json()).toEqual({
      totalJobs: 9,
      activeJobs: 1,
      queuedJobs: 1,
      awaitingConfirmationJobs: 1,
      completedJobs: 3,
      failedJobs: 1,
      interruptedJobs: 1,
      cancelledJobs: 1,
      translatedLines: 123,
      cacheHits: 40,
      cacheMisses: 20,
      cacheHitRate: 66.7,
      memoryEntries: 2,
      totalCostUsd: 0.05,
      costIncomplete: true
    })
  })

  describe('GET /api/v1/stats cache', () => {
    const getStats = async (): Promise<{
      totalJobs: number
      queuedJobs: number
      activeJobs: number
      translatedLines: number
      completedJobs: number
      totalCostUsd: number
    }> => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/v1/stats',
        headers: { 'x-api-key': READ_KEY }
      })
      expect(res.statusCode).toBe(200)
      return res.json()
    }

    beforeEach(async () => {
      await jobRepo.insert({
        id: 'c1',
        kind: 'translate',
        spec: { source: '/a/1.srt' },
        status: 'queued'
      })
    })

    it('serves consecutive polls from the snapshot without re-reading the jobs table', async () => {
      expect((await getStats()).totalJobs).toBe(1)
      expect((await getStats()).totalJobs).toBe(1)
      expect((await getStats()).totalJobs).toBe(1)
      expect(statsRows).toHaveBeenCalledTimes(1)
    })

    it('shares one read between concurrent polls', async () => {
      await Promise.all([getStats(), getStats(), getStats()])
      expect(statsRows).toHaveBeenCalledTimes(1)
    })

    it('recomputes after a job is created or removed, even without an event', async () => {
      await getStats()
      await jobRepo.insert({
        id: 'c2',
        kind: 'translate',
        spec: { source: '/a/2.srt' },
        status: 'queued'
      })
      expect((await getStats()).totalJobs).toBe(2)
      await jobRepo.delete('c2')
      expect((await getStats()).totalJobs).toBe(1)
      expect(statsRows).toHaveBeenCalledTimes(3)
    })

    it('recomputes after a job row is updated (retry, confirm) without an event', async () => {
      await getStats()
      nowMs += 1
      await jobRepo.update('c1', { status: 'running' })
      const stats = await getStats()
      expect(stats.queuedJobs).toBe(0)
      expect(stats.activeJobs).toBe(1)
    })

    it('a jobs:progress event drops the snapshot even when the fingerprint did not move', async () => {
      await getStats()
      // Same millisecond: count and MAX(updated_at) are unchanged, only the event says so.
      await jobRepo.update('c1', {
        status: 'running',
        progress: { step: 'translate', translation: { done: 7, total: 10, cached: 0 } }
      })
      expect((await getStats()).activeJobs).toBe(0)

      bus.emit('jobs:progress', {
        id: 'c1',
        status: 'running',
        progress: { step: 'translate', translation: { done: 7, total: 10, cached: 0 } }
      })
      const stats = await getStats()
      expect(stats.activeJobs).toBe(1)
      expect(stats.translatedLines).toBe(7)
      expect(statsRows).toHaveBeenCalledTimes(2)
    })

    it('completion events invalidate the snapshot', async () => {
      await getStats()
      await jobRepo.update('c1', {
        status: 'completed',
        result: { outputs: [], warnings: [], cache: { hits: 4, misses: 6 } }
      })
      bus.emit('jobs:progress', { id: 'c1', status: 'completed', progress: { step: null } })
      expect((await getStats()).translatedLines).toBe(10)
    })

    it('archiving keeps the stats, a permanent delete changes them', async () => {
      await jobRepo.update('c1', {
        status: 'completed',
        result: {
          outputs: [],
          warnings: [],
          cache: { hits: 4, misses: 6 },
          usage: { cost: 0.5 }
        } as never
      })
      await jobRepo.insert({
        id: 'c2',
        kind: 'translate',
        spec: { source: '/a/2.srt' },
        status: 'queued'
      })
      const before = await getStats()
      expect(before.completedJobs).toBe(1)
      expect(before.queuedJobs).toBe(1)
      expect(before.totalCostUsd).toBe(0.5)

      // Same millisecond: only the archived count moves the fingerprint.
      await jobRepo.archiveMany([{ id: 'c1', artifacts: {} }], ['completed'])
      expect(await getStats()).toEqual(before)

      await jobRepo.delete('c1')
      const after = await getStats()
      expect(after.completedJobs).toBe(0)
      expect(after.translatedLines).toBe(0)
      expect(after.totalCostUsd).toBe(0)
      expect(after.queuedJobs).toBe(1)
    })

    it('ignores unrelated events', async () => {
      await getStats()
      bus.emit('sidecars:changed', null)
      await getStats()
      expect(statsRows).toHaveBeenCalledTimes(1)
    })
  })

  it('supports pagination, status filtering, and validates query params on GET /api/v1/jobs', async () => {
    await jobRepo.insert({
      id: 'job-1',
      kind: 'extract',
      spec: { kind: 'extract', source: '/media/Show/ep01.mkv' },
      status: 'completed'
    })
    nowMs += 100
    await jobRepo.insert({
      id: 'job-2',
      kind: 'pipeline',
      spec: {
        kind: 'pipeline',
        source: 'C:\\Videos\\Anime\\ep02.mkv',
        targetLang: 'pt-BR',
        preset: { id: 'p1', name: 'Anime', model: 'deepseek/deepseek-chat' },
        media: {
          details: { title: 'Frieren', kind: 'series' },
          episode: { season: 1, episode: 2, title: 'x' }
        }
      },
      status: 'running'
    })
    await jobRepo.update('job-2', {
      step: 'translate',
      startedAt: new Date(nowMs + 10),
      progress: {
        step: 'translate',
        translation: { done: 25, total: 100, cached: 10 },
        cost: 0.0042
      }
    })
    nowMs += 100
    await jobRepo.insert({
      id: 'job-3',
      kind: 'translate',
      spec: { kind: 'translate', source: '/media/Show/ep03.srt', targetLang: 'en' },
      status: 'failed'
    })
    await jobRepo.update('job-3', {
      step: 'translate',
      error: { code: 'LLM_UNAVAILABLE', message: 'Failed reading /secret/path/file.srt' }
    })

    const page1 = await app.inject({
      method: 'GET',
      url: '/api/v1/jobs?limit=2&offset=0',
      headers: { 'x-api-key': READ_KEY }
    })
    expect(page1.statusCode).toBe(200)
    const p1 = page1.json()
    expect(Object.keys(p1).sort()).toEqual(['hasMore', 'items', 'limit', 'offset', 'total'])
    expect(p1.total).toBe(3)
    expect(p1.limit).toBe(2)
    expect(p1.offset).toBe(0)
    expect(p1.hasMore).toBe(true)
    expect(p1.items.map((i: { id: string }) => i.id)).toEqual(['job-3', 'job-2'])

    expect(Object.keys(p1.items[1]).sort()).toEqual([
      'cacheHits',
      'costUsd',
      'createdAt',
      'errorCode',
      'finishedAt',
      'id',
      'kind',
      'linesDone',
      'linesTotal',
      'mediaTitle',
      'model',
      'progressPercent',
      'source',
      'startedAt',
      'status',
      'step',
      'targetLang',
      'updatedAt'
    ])
    expect(p1.items[1]).toMatchObject({
      id: 'job-2',
      kind: 'pipeline',
      status: 'running',
      step: 'translate',
      source: 'ep02.mkv',
      progressPercent: 25,
      linesDone: 25,
      linesTotal: 100,
      cacheHits: 10,
      costUsd: 0.0042,
      model: 'deepseek/deepseek-chat',
      targetLang: 'pt-BR',
      mediaTitle: 'Frieren',
      errorCode: null
    })
    expect(p1.items[0]).toMatchObject({
      id: 'job-3',
      status: 'failed',
      source: 'ep03.srt',
      errorCode: 'LLM_UNAVAILABLE'
    })

    const page2 = await app.inject({
      method: 'GET',
      url: '/api/v1/jobs?limit=2&offset=2',
      headers: { 'x-api-key': READ_KEY }
    })
    expect(page2.statusCode).toBe(200)
    expect(page2.json()).toMatchObject({
      total: 3,
      limit: 2,
      offset: 2,
      hasMore: false
    })
    expect(page2.json().items[0]).toMatchObject({
      id: 'job-1',
      status: 'completed',
      source: 'ep01.mkv',
      progressPercent: 100
    })

    const filtered = await app.inject({
      method: 'GET',
      url: '/api/v1/jobs?status=running',
      headers: { 'x-api-key': READ_KEY }
    })
    expect(filtered.statusCode).toBe(200)
    expect(filtered.json().total).toBe(1)
    expect(filtered.json().items.map((i: { id: string }) => i.id)).toEqual(['job-2'])

    for (const bad of [
      '/api/v1/jobs?limit=0',
      '/api/v1/jobs?limit=101',
      '/api/v1/jobs?limit=abc',
      '/api/v1/jobs?offset=-1',
      '/api/v1/jobs?status=bogus'
    ]) {
      const res = await app.inject({
        method: 'GET',
        url: bad,
        headers: { 'x-api-key': READ_KEY }
      })
      expect(res.statusCode, bad).toBe(400)
    }
  })

  it('never leaks full paths, keys, prompts, synopses, or subtitle excerpts in any /api/v1 response', async () => {
    const secrets = [
      '/mnt/private-nas/anime',
      '/mnt/private-nas/output',
      'SUPER_SECRET_SYSTEM_PROMPT',
      'PRIVATE_GLOSSARY_RULE',
      'SECRET_USER_NOTES',
      'SECRET_TMDB_SYNOPSIS',
      'Secret subtitle dialogue line!',
      'error leaked path /etc/shadow',
      READ_KEY
    ]

    await jobRepo.insert({
      id: 'sensitive-job',
      kind: 'pipeline',
      spec: {
        kind: 'pipeline',
        source: '/mnt/private-nas/anime/episode-01.mkv',
        outputDir: '/mnt/private-nas/output',
        targetLang: 'pt-BR',
        notes: 'SECRET_USER_NOTES',
        preset: {
          id: 'p1',
          name: 'Custom',
          model: 'openai/gpt-5',
          prompt: 'SUPER_SECRET_SYSTEM_PROMPT',
          glossary: [{ source: 'Senpai', rule: 'PRIVATE_GLOSSARY_RULE' }]
        },
        media: {
          details: {
            title: 'Public Title',
            kind: 'series',
            synopsis: 'SECRET_TMDB_SYNOPSIS'
          }
        }
      },
      status: 'failed'
    })
    await jobRepo.update('sensitive-job', {
      result: {
        outputs: ['/mnt/private-nas/output/episode-01.mkv'],
        subtitle: '/mnt/private-nas/output/episode-01.pt-BR.srt',
        warnings: [],
        failedLines: [
          {
            cueId: 1,
            reason: 'UNTRANSLATED_VALIDATION_FAILED',
            excerpt: 'Secret subtitle dialogue line!'
          }
        ]
      },
      error: {
        code: 'INTERNAL',
        message: 'error leaked path /etc/shadow'
      }
    })

    for (const url of ['/api/v1/health', '/api/v1/stats', '/api/v1/jobs']) {
      const res = await app.inject({
        method: 'GET',
        url,
        headers: { 'x-api-key': READ_KEY }
      })
      expect(res.statusCode).toBe(200)
      for (const secret of secrets) {
        expect(res.body, `${url} leaked "${secret}"`).not.toContain(secret)
      }
    }

    const jobsBody = (
      await app.inject({ method: 'GET', url: '/api/v1/jobs', headers: { 'x-api-key': READ_KEY } })
    ).json()
    expect(jobsBody.items[0].source).toBe('episode-01.mkv')
  })
})
