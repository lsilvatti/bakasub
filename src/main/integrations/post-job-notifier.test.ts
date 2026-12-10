import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Job, JobKind, JobStatus } from '../../shared/ipc-contract'
import { JobRepository } from '../database/repositories/job.repository'
import { SecretsRepository } from '../database/repositories/secrets.repository'
import { SettingsRepository } from '../database/repositories/settings.repository'
import { openTestDatabase } from '../database/test-db'
import { AppError } from '../errors'
import { createEventBus, type EventBus } from '../events/event-bus'
import { JobManager } from '../jobs/job-manager'
import { trackJobTransition } from '../jobs/job-transitions'
import { testPresetSource } from '../presets/test-presets'
import { ShutdownCoordinator } from '../services/shutdown-coordinator'
import { SecretVault } from '../settings/secret-vault'
import { SettingsService } from '../settings/settings.service'
import { IntegrationsService } from './integrations.service'
import { BAZARR_MISS_RELOAD_COOLDOWN_MS } from './bazarr-library'
import { BazarrClient, type BazarrMovie, type BazarrSeries } from './bazarr-client'
import { BazarrLibraryIndex } from './bazarr-library'
import { JellyfinClient, JellyfinError } from './jellyfin-client'
import {
  createBazarrPostJobNotifier,
  createJellyfinPostJobNotifier,
  createRadarrPostJobNotifier,
  createSonarrPostJobNotifier,
  POST_JOB_DEBOUNCE_MS,
  POST_JOB_MAX_WAIT_MS,
  POST_JOB_SHUTDOWN_FLUSH_MS,
  PostJobNotifier,
  subscribePostJobNotifiers
} from './post-job-notifier'
import { RadarrClient } from './radarr-client'
import { SonarrClient } from './sonarr-client'

async function flushMicrotasks(): Promise<void> {
  for (let i = 0; i < 6; i++) await Promise.resolve()
}

function makeJob(
  id: string,
  status: JobStatus,
  outputs: string[],
  kind: JobKind = 'translate'
): Pick<Job, 'id' | 'kind' | 'status' | 'result'> {
  return {
    id,
    kind,
    status,
    result: outputs.length > 0 ? { outputs, warnings: [] } : { outputs: [], warnings: [] }
  }
}

describe('PostJobNotifier (generic & Jellyfin)', () => {
  let t: Awaited<ReturnType<typeof openTestDatabase>>
  let integrations: IntegrationsService
  let events: EventBus
  let jobsById: Map<string, Pick<Job, 'id' | 'kind' | 'status' | 'result'>>
  let notifyPathsUpdated: ReturnType<
    typeof vi.fn<(paths: readonly string[], signal?: AbortSignal) => Promise<void>>
  >
  let logWarn: ReturnType<typeof vi.fn<(...data: unknown[]) => void>>
  let nowMs: number

  beforeEach(async () => {
    vi.useFakeTimers()
    nowMs = Date.parse('2026-12-04T12:00:00.000Z')
    t = await openTestDatabase()
    const settings = new SettingsService(new SettingsRepository(t.db))
    const vault = await SecretVault.open(new SecretsRepository(t.db), null)
    integrations = new IntegrationsService(settings, vault)
    events = createEventBus()
    jobsById = new Map()
    notifyPathsUpdated = vi
      .fn<(paths: readonly string[], signal?: AbortSignal) => Promise<void>>()
      .mockResolvedValue(undefined)
    logWarn = vi.fn<(...data: unknown[]) => void>()
  })

  afterEach(() => {
    vi.useRealTimers()
    t.close()
  })

  function buildJellyfinSubscription(): {
    notifier: PostJobNotifier<string>
    sub: ReturnType<typeof subscribePostJobNotifiers>
  } {
    const notifier = createJellyfinPostJobNotifier({
      integrations,
      jellyfin: { notifyPathsUpdated },
      log: { warn: logWarn },
      now: () => nowMs
    })
    const sub = subscribePostJobNotifiers({
      events,
      getJob: async (id) => {
        const job = jobsById.get(id)
        if (!job) throw new Error(`missing job ${id}`)
        return job
      },
      notifiers: [notifier],
      log: { warn: logWarn }
    })
    return { notifier, sub }
  }

  function emitJob(
    id: string,
    status: JobStatus,
    outputs: string[],
    kind: JobKind = 'translate'
  ): void {
    jobsById.set(id, makeJob(id, status, outputs, kind))
    events.emit('jobs:progress', { id, status, progress: { step: null } })
  }

  it('coalesces 3 jobs finishing within 2 s into 1 Jellyfin call with 3 mapped paths', async () => {
    await integrations.set({
      id: 'jellyfin',
      enabled: true,
      url: 'http://jellyfin.local:8096',
      apiKey: 'jf-secret-key',
      pathMappings: [{ from: '/data/media', to: '/media' }]
    })

    const { sub } = buildJellyfinSubscription()
    expect(sub.getLastAttempt('jellyfin')).toBeNull()

    emitJob('j1', 'completed', ['/data/media/Anime/ep01.pt-BR.srt'], 'translate')
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(1_000)
    nowMs += 1_000

    emitJob('j2', 'completed', ['/data/media/Anime/ep02.en.ass'], 'extract')
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(1_000)
    nowMs += 1_000

    emitJob('j3', 'completed-with-warnings', ['/data/media/Anime/ep03.mkv'], 'mux')
    await flushMicrotasks()

    // Still inside the 5 s debounce window from j3: nothing sent yet.
    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS - 1)
    expect(notifyPathsUpdated).not.toHaveBeenCalled()

    nowMs += POST_JOB_DEBOUNCE_MS
    await vi.advanceTimersByTimeAsync(1)
    await sub.idle()

    expect(notifyPathsUpdated).toHaveBeenCalledTimes(1)
    expect(notifyPathsUpdated.mock.calls[0]?.[0]).toEqual([
      '/media/Anime/ep01.pt-BR.srt',
      '/media/Anime/ep02.en.ass',
      '/media/Anime/ep03.mkv'
    ])
    expect(sub.getLastAttempt('jellyfin')).toEqual({
      at: new Date(nowMs).toISOString(),
      ok: true,
      count: 3
    })

    sub.dispose()
  })

  it('deduplicates repeated paths and flushes at the 30 s max-wait ceiling during long batches', async () => {
    await integrations.set({
      id: 'jellyfin',
      enabled: true,
      url: 'http://jellyfin.local:8096',
      apiKey: 'jf-secret-key'
    })

    const { sub } = buildJellyfinSubscription()

    // Emit jobs every 3 s (< 5 s debounce) for 30 s, including a duplicate path.
    emitJob('j0', 'completed', ['/media/dup.srt', '/media/0.srt'])
    await flushMicrotasks()

    for (let step = 1; step <= 9; step++) {
      await vi.advanceTimersByTimeAsync(3_000)
      nowMs += 3_000
      emitJob(`j${step}`, 'completed', ['/media/dup.srt', `/media/${step}.srt`])
      await flushMicrotasks()
    }

    // At 27 s nothing has fired yet because debounce keeps resetting.
    expect(notifyPathsUpdated).not.toHaveBeenCalled()

    // Advancing the remaining 3 s hits the 30 s ceiling from j0.
    nowMs += 3_000
    await vi.advanceTimersByTimeAsync(3_000)
    await sub.idle()

    expect(notifyPathsUpdated).toHaveBeenCalledTimes(1)
    const sent = notifyPathsUpdated.mock.calls[0]?.[0] as string[]
    expect(sent).toHaveLength(11) // dup.srt once + 0..9
    expect(sent.filter((p) => p === '/media/dup.srt')).toHaveLength(1)
    expect(sub.getLastAttempt('jellyfin')).toEqual({
      at: new Date(nowMs).toISOString(),
      ok: true,
      count: 11
    })

    sub.dispose()
  })

  it('ignores failed, cancelled, interrupted, non-terminal jobs, and succeeded jobs with no output', async () => {
    await integrations.set({
      id: 'jellyfin',
      enabled: true,
      url: 'http://jellyfin.local:8096',
      apiKey: 'jf-secret-key'
    })

    const { sub } = buildJellyfinSubscription()

    emitJob('j-queued', 'queued', ['/media/ignored1.srt'])
    emitJob('j-running', 'running', ['/media/ignored2.srt'])
    emitJob('j-awaiting', 'awaiting-confirmation', ['/media/ignored3.srt'])
    emitJob('j-failed', 'failed', ['/media/ignored4.srt'])
    emitJob('j-cancelled', 'cancelled', ['/media/ignored5.srt'])
    emitJob('j-interrupted', 'interrupted', ['/media/ignored6.srt'])
    emitJob('j-empty', 'completed', [])
    jobsById.set('j-null-result', {
      id: 'j-null-result',
      kind: 'translate',
      status: 'completed',
      result: null
    })
    events.emit('jobs:progress', {
      id: 'j-null-result',
      status: 'completed',
      progress: { step: null }
    })

    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(POST_JOB_MAX_WAIT_MS + 1_000)
    await sub.idle()

    expect(notifyPathsUpdated).not.toHaveBeenCalled()
    expect(sub.getLastAttempt('jellyfin')).toBeNull()

    sub.dispose()
  })

  it('does not accumulate when integration is disabled or missing an API key', async () => {
    const { sub } = buildJellyfinSubscription()

    // Case 1: disabled (default)
    emitJob('j1', 'completed', ['/media/a.srt'])
    await flushMicrotasks()

    // Case 2: enabled, but no API key
    await integrations.set({ id: 'jellyfin', enabled: true, url: 'http://jellyfin.local:8096' })
    emitJob('j2', 'completed', ['/media/b.srt'])
    await flushMicrotasks()

    // Even if an API key is added afterwards, nothing from earlier jobs should have been queued.
    await integrations.set({ id: 'jellyfin', apiKey: 'jf-secret-key' })
    await vi.advanceTimersByTimeAsync(POST_JOB_MAX_WAIT_MS)
    await sub.idle()

    expect(notifyPathsUpdated).not.toHaveBeenCalled()
    expect(sub.getLastAttempt('jellyfin')).toBeNull()

    // Case 3: enabled + key, then disabled before debounce fires -> no call
    emitJob('j3', 'completed', ['/media/c.srt'])
    await flushMicrotasks()
    await integrations.set({ id: 'jellyfin', enabled: false })
    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
    await sub.idle()

    expect(notifyPathsUpdated).not.toHaveBeenCalled()
    expect(sub.getLastAttempt('jellyfin')).toBeNull()

    sub.dispose()
  })

  it('records ok: false with error code when Jellyfin fails without affecting job status, and clears error on next success', async () => {
    await integrations.set({
      id: 'jellyfin',
      enabled: true,
      url: 'http://jellyfin.local:8096',
      apiKey: 'jf-secret-key'
    })

    notifyPathsUpdated.mockRejectedValueOnce(
      new JellyfinError('HTTP_502', 'Jellyfin HTTP_502 on POST /Library/Media/Updated', {
        status: 502
      })
    )

    const { sub } = buildJellyfinSubscription()

    emitJob('j-err', 'completed', ['/media/a.srt', '/media/b.srt'])
    await flushMicrotasks()
    nowMs += POST_JOB_DEBOUNCE_MS
    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
    await sub.idle()

    // Job itself remains completed in our store / untouched.
    expect(jobsById.get('j-err')?.status).toBe('completed')
    expect(sub.getLastAttempt('jellyfin')).toEqual({
      at: new Date(nowMs).toISOString(),
      ok: false,
      count: 2,
      error: 'JELLYFIN_HTTP'
    })
    expect(logWarn).toHaveBeenCalledTimes(1)

    // Subsequent success clears the error.
    emitJob('j-ok', 'completed', ['/media/c.srt'])
    await flushMicrotasks()
    nowMs += POST_JOB_DEBOUNCE_MS
    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
    await sub.idle()

    expect(sub.getLastAttempt('jellyfin')).toEqual({
      at: new Date(nowMs).toISOString(),
      ok: true,
      count: 1
    })

    sub.dispose()
  })

  it('discards pending paths on shutdown without waiting for the debounce and aborts in-flight calls', async () => {
    await integrations.set({
      id: 'jellyfin',
      enabled: true,
      url: 'http://jellyfin.local:8096',
      apiKey: 'jf-secret-key'
    })

    const shutdown = new ShutdownCoordinator()
    const { sub } = buildJellyfinSubscription()
    shutdown.register('post-job-notifiers', () => sub.dispose())

    emitJob('j-pending', 'completed', ['/media/pending.srt'])
    await flushMicrotasks()

    // Shutdown completes immediately without waiting for the 5 s debounce.
    let resolved = false
    const stopPromise = shutdown.run().then(() => {
      resolved = true
    })
    await flushMicrotasks()
    expect(resolved).toBe(true)
    await stopPromise

    // Advancing timers past debounce/maxWait must never trigger Jellyfin.
    await vi.advanceTimersByTimeAsync(POST_JOB_MAX_WAIT_MS + 5_000)
    expect(notifyPathsUpdated).not.toHaveBeenCalled()

    // Also verify an in-flight notify receives abort signal on dispose.
    const inflightSignals: AbortSignal[] = []
    const hangingTarget = vi.fn((_items: readonly string[], signal: AbortSignal) => {
      inflightSignals.push(signal)
      return new Promise<void>(() => undefined)
    })
    const notifier2 = new PostJobNotifier({
      target: {
        id: 'jellyfin',
        isActive: async () => true,
        notify: hangingTarget
      },
      debounceMs: 100,
      maxWaitMs: 500
    })
    await notifier2.enqueue(['/media/inflight.srt'])
    await vi.advanceTimersByTimeAsync(100)
    expect(hangingTarget).toHaveBeenCalledTimes(1)
    expect(inflightSignals[0]?.aborted).toBe(false)

    notifier2.dispose()
    expect(inflightSignals[0]?.aborted).toBe(true)
  })

  it('keeps JobManager job status completed when JellyfinClient HTTP request fails', async () => {
    vi.useRealTimers()
    const tempDir = mkdtempSync(join(tmpdir(), 'bakasub-postjob-'))
    const sourceSrt = join(tempDir, 'ep01.srt')
    const outSrt = join(tempDir, 'ep01.pt-BR.srt')
    writeFileSync(sourceSrt, '1\n00:00:01,000 --> 00:00:02,000\nHi\n')

    const repo = new JobRepository(t.db)
    const manager = new JobManager({
      repo,
      runner: {
        run: async () => ({ status: 'completed', result: { outputs: [outSrt], warnings: [] } })
      },
      presets: testPresetSource(),
      workRoot: join(tempDir, 'work'),
      concurrency: () => 2,
      emit: (e) => events.emit('jobs:progress', e)
    })
    await manager.init()

    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 503 }))
    const jellyfin = new JellyfinClient({
      getConfig: () => integrations.getConfig('jellyfin'),
      getApiKey: () => integrations.getApiKey('jellyfin'),
      fetch: fetchMock as unknown as typeof fetch,
      log: { error: vi.fn() }
    })

    await integrations.set({
      id: 'jellyfin',
      enabled: true,
      url: 'http://127.0.0.1:8096',
      apiKey: 'jf-secret-key',
      pathMappings: [{ from: tempDir, to: '/jellyfin/media' }]
    })

    const notifier = createJellyfinPostJobNotifier({
      integrations,
      jellyfin,
      debounceMs: 25,
      maxWaitMs: 200,
      log: { warn: logWarn }
    })
    const sub = subscribePostJobNotifiers({
      events,
      getJob: (id) => manager.get(id),
      notifiers: [notifier],
      log: { warn: logWarn }
    })

    try {
      const created = await manager.create({
        kind: 'translate',
        source: sourceSrt,
        presetId: 'p-test'
      })

      const deadline = Date.now() + 3000
      while ((await manager.get(created.id)).status !== 'completed') {
        if (Date.now() > deadline) throw new Error('job did not complete')
        await new Promise((r) => setTimeout(r, 10))
      }

      await new Promise((r) => setTimeout(r, 80))
      await sub.idle()

      const finishedJob = await manager.get(created.id)
      expect(finishedJob.status).toBe('completed')
      expect(fetchMock).toHaveBeenCalledTimes(1)
      expect(JSON.parse(String(fetchMock.mock.calls[0]?.[1]?.body))).toEqual({
        Updates: [{ Path: '/jellyfin/media/ep01.pt-BR.srt', UpdateType: 'Modified' }]
      })
      expect(sub.getLastAttempt('jellyfin')).toMatchObject({
        ok: false,
        count: 1,
        error: 'JELLYFIN_HTTP'
      })
    } finally {
      sub.dispose()
      await manager.dispose(100)
      rmSync(tempDir, { recursive: true, force: true })
    }
  })

  it('supports pluggable non-string targets (e.g. Sonarr/Radarr series/movie rescans)', async () => {
    type RescanItem = { kind: 'series'; id: number }
    const sent: RescanItem[][] = []
    const notifier = new PostJobNotifier<RescanItem>({
      target: {
        id: 'sonarr',
        isActive: async () => true,
        notify: async (items) => {
          sent.push([...items])
        }
      },
      keyOf: (item) => `${item.kind}:${item.id}`,
      errorCode: (err) => (err instanceof AppError ? err.code : 'INTERNAL'),
      now: () => nowMs
    })

    await notifier.enqueue([{ kind: 'series', id: 10 }])
    await notifier.enqueue([
      { kind: 'series', id: 10 },
      { kind: 'series', id: 20 }
    ])
    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
    await notifier.idle()

    expect(sent).toEqual([
      [
        { kind: 'series', id: 10 },
        { kind: 'series', id: 20 }
      ]
    ])
    expect(notifier.getLastAttempt()).toEqual({
      at: new Date(nowMs).toISOString(),
      ok: true,
      count: 2
    })

    notifier.dispose()
  })

  it('ignores restored: true job events from cancelled line retries and emits integrations:attempt live', async () => {
    await integrations.set({
      id: 'jellyfin',
      enabled: true,
      url: 'http://jellyfin.local:8096',
      apiKey: 'jf-secret-key'
    })

    const attemptEvents: Array<{ id: string; ok: boolean; count: number }> = []
    const offAttempt = events.subscribe((ev) => {
      if (ev.channel === 'integrations:attempt') {
        attemptEvents.push({
          id: ev.payload.id,
          ok: ev.payload.attempt.ok,
          count: ev.payload.attempt.count
        })
      }
    })

    const { sub } = buildJellyfinSubscription()

    // Cancelled line retry transitions running -> completed-with-warnings with restored: true: must not notify.
    jobsById.set('j-restored', makeJob('j-restored', 'completed-with-warnings', ['/media/old.srt']))
    events.emit('jobs:progress', { id: 'j-restored', status: 'running', progress: { step: null } })
    events.emit('jobs:progress', {
      id: 'j-restored',
      status: 'completed-with-warnings',
      progress: { step: null },
      restored: true
    })
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
    await sub.idle()

    expect(notifyPathsUpdated).not.toHaveBeenCalled()
    expect(attemptEvents).toEqual([])

    // Real completion emits integrations:attempt when the coalesced batch flushes.
    emitJob('j-live', 'completed', ['/media/live.srt'])
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
    await sub.idle()

    expect(notifyPathsUpdated).toHaveBeenCalledTimes(1)
    expect(attemptEvents).toEqual([{ id: 'jellyfin', ok: true, count: 1 }])

    offAttempt()
    sub.dispose()
  })

  describe('shutdown flush, flush serialization and status tracking', () => {
    function deferred(): { promise: Promise<void>; resolve: () => void } {
      let resolve!: () => void
      const promise = new Promise<void>((r) => {
        resolve = r
      })
      return { promise, resolve }
    }

    it('flushes paths still in the debounce window on shutdown, without waiting 5 s', async () => {
      await integrations.set({
        id: 'jellyfin',
        enabled: true,
        url: 'http://jellyfin.local:8096',
        apiKey: 'jf-secret-key'
      })
      const shutdown = new ShutdownCoordinator()
      const { sub } = buildJellyfinSubscription()
      shutdown.register('post-job-notifiers', () => sub.flushAndDispose())

      emitJob('j-pending', 'completed', ['/media/pending.srt'])
      await flushMicrotasks()
      expect(notifyPathsUpdated).not.toHaveBeenCalled()

      await shutdown.run()

      expect(notifyPathsUpdated).toHaveBeenCalledTimes(1)
      expect(notifyPathsUpdated.mock.calls[0]?.[0]).toEqual(['/media/pending.srt'])

      // Disposed afterwards: neither the old timers nor new jobs reach Jellyfin again.
      emitJob('j-late', 'completed', ['/media/late.srt'])
      await vi.advanceTimersByTimeAsync(POST_JOB_MAX_WAIT_MS + 5_000)
      expect(notifyPathsUpdated).toHaveBeenCalledTimes(1)
    })

    it('caps the shutdown flush at 2500 ms and aborts the request still in flight', async () => {
      const signals: AbortSignal[] = []
      const warn = vi.fn<(...data: unknown[]) => void>()
      const notifier = new PostJobNotifier({
        target: {
          id: 'jellyfin',
          isActive: async () => true,
          notify: (_items, signal) => {
            signals.push(signal)
            return new Promise<void>(() => undefined)
          }
        },
        log: { warn }
      })
      await notifier.enqueue(['/media/hang.srt'])

      let done = false
      const stop = notifier.flushAndDispose().then(() => {
        done = true
      })
      await vi.advanceTimersByTimeAsync(POST_JOB_SHUTDOWN_FLUSH_MS - 1)
      expect(signals).toHaveLength(1)
      expect(done).toBe(false)
      expect(signals[0]?.aborted).toBe(false)

      await vi.advanceTimersByTimeAsync(1)
      await stop
      expect(done).toBe(true)
      expect(signals[0]?.aborted).toBe(true)
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('timed out after 2500 ms'))
    })

    it('ignores items enqueued after the shutdown flush started', async () => {
      const notify = vi
        .fn<(items: readonly string[]) => Promise<void>>()
        .mockResolvedValue(undefined)
      const notifier = new PostJobNotifier({
        target: { id: 'jellyfin', isActive: async () => true, notify }
      })
      await notifier.enqueue(['/media/a.srt'])
      const stop = notifier.flushAndDispose()
      await notifier.enqueue(['/media/b.srt'])
      await stop
      expect(notify).toHaveBeenCalledTimes(1)
      expect(notify.mock.calls[0]?.[0]).toEqual(['/media/a.srt'])
    })

    it('runs overlapping flushes one after the other and records attempts in send order', async () => {
      const gates: Array<{ promise: Promise<void>; resolve: () => void }> = []
      const sent: string[][] = []
      let inFlight = 0
      let maxInFlight = 0
      let clock = 0
      const notifier = new PostJobNotifier({
        target: {
          id: 'jellyfin',
          isActive: async () => true,
          notify: async (items) => {
            sent.push([...items])
            inFlight++
            maxInFlight = Math.max(maxInFlight, inFlight)
            const gate = deferred()
            gates.push(gate)
            await gate.promise
            inFlight--
          }
        },
        debounceMs: 100,
        maxWaitMs: 1_000,
        now: () => ++clock
      })
      const attempts: number[] = []
      notifier.onAttempt((a) => attempts.push(a.count))

      await notifier.enqueue(['/media/a.srt'])
      await vi.advanceTimersByTimeAsync(100)
      expect(sent).toEqual([['/media/a.srt']])

      // Second window closes while the first request is still pending: it must wait its turn.
      await notifier.enqueue(['/media/b.srt', '/media/c.srt'])
      await vi.advanceTimersByTimeAsync(100)
      expect(sent).toHaveLength(1)

      gates[0]?.resolve()
      await vi.advanceTimersByTimeAsync(0)
      expect(sent).toEqual([['/media/a.srt'], ['/media/b.srt', '/media/c.srt']])

      gates[1]?.resolve()
      await notifier.idle()
      expect(maxInFlight).toBe(1)
      expect(attempts).toEqual([1, 2])
      expect(notifier.getLastAttempt()?.count).toBe(2)
      notifier.dispose()
    })

    it('forgets a job once it reaches a terminal status', () => {
      const lastStatus = new Map<string, JobStatus>()
      expect(trackJobTransition(lastStatus, 'j1', 'running')).toBe(true)
      expect(trackJobTransition(lastStatus, 'j1', 'running')).toBe(false)
      expect(lastStatus.get('j1')).toBe('running')

      for (const [id, status] of [
        ['j1', 'completed'],
        ['j2', 'completed-with-warnings'],
        ['j3', 'failed'],
        ['j4', 'cancelled'],
        ['j5', 'interrupted']
      ] as const) {
        trackJobTransition(lastStatus, id, 'running')
        expect(trackJobTransition(lastStatus, id, status)).toBe(true)
      }
      expect(lastStatus.size).toBe(0)

      // A retry starts a fresh cycle.
      expect(trackJobTransition(lastStatus, 'j1', 'queued')).toBe(true)
      expect(lastStatus.get('j1')).toBe('queued')
    })

    it('still notifies a retried job that completes again', async () => {
      await integrations.set({
        id: 'jellyfin',
        enabled: true,
        url: 'http://jellyfin.local:8096',
        apiKey: 'jf-secret-key'
      })
      const { sub } = buildJellyfinSubscription()
      emitJob('j-retry', 'running', [])
      emitJob('j-retry', 'completed', ['/media/one.srt'])
      await flushMicrotasks()
      await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
      await sub.idle()

      emitJob('j-retry', 'queued', [])
      emitJob('j-retry', 'running', [])
      emitJob('j-retry', 'completed', ['/media/two.srt'])
      await flushMicrotasks()
      await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
      await sub.idle()

      expect(notifyPathsUpdated.mock.calls.map((c) => c[0])).toEqual([
        ['/media/one.srt'],
        ['/media/two.srt']
      ])
      sub.dispose()
    })
  })
})

interface RecordedBazarrRequest {
  method: string
  url: string
  headers: Record<string, string | string[] | undefined>
  body: string
}

async function startFakeBazarrServer(opts: {
  series?: BazarrSeries[]
  movies?: BazarrMovie[]
  patchStatus?: () => number
}): Promise<{
  url: string
  requests: RecordedBazarrRequest[]
  patchRequests: RecordedBazarrRequest[]
  close: () => Promise<void>
}> {
  const requests: RecordedBazarrRequest[] = []
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const recorded: RecordedBazarrRequest = {
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8')
      }
      requests.push(recorded)

      if (recorded.method === 'GET' && recorded.url === '/api/series') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: opts.series ?? [], total: (opts.series ?? []).length }))
        return
      }
      if (recorded.method === 'GET' && recorded.url === '/api/movies') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ data: opts.movies ?? [], total: (opts.movies ?? []).length }))
        return
      }
      if (
        recorded.method === 'PATCH' &&
        (recorded.url === '/api/series' || recorded.url === '/api/movies')
      ) {
        const status = opts.patchStatus?.() ?? 204
        res.writeHead(status)
        res.end()
        return
      }
      res.writeHead(404)
      res.end()
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    get patchRequests() {
      return requests.filter((r) => r.method === 'PATCH')
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

describe('PostJobNotifier (Bazarr with fake server & fake timers)', () => {
  let t: Awaited<ReturnType<typeof openTestDatabase>>
  let integrations: IntegrationsService
  let events: EventBus
  let jobsById: Map<string, Pick<Job, 'id' | 'kind' | 'status' | 'result'>>
  let logWarn: ReturnType<typeof vi.fn<(...data: unknown[]) => void>>
  let nowMs: number
  const servers: Array<{ close: () => Promise<void> }> = []

  beforeEach(async () => {
    vi.useFakeTimers()
    nowMs = Date.parse('2026-12-04T15:00:00.000Z')
    t = await openTestDatabase()
    const settings = new SettingsService(new SettingsRepository(t.db))
    const vault = await SecretVault.open(new SecretsRepository(t.db), null)
    integrations = new IntegrationsService(settings, vault)
    events = createEventBus()
    jobsById = new Map()
    logWarn = vi.fn<(...data: unknown[]) => void>()
  })

  afterEach(async () => {
    vi.useRealTimers()
    while (servers.length > 0) {
      await servers.pop()!.close()
    }
    t.close()
  })

  function buildBazarrSubscription(): {
    sub: ReturnType<typeof subscribePostJobNotifiers>
    library: BazarrLibraryIndex
  } {
    const bazarr = new BazarrClient({
      getConfig: () => integrations.getConfig('bazarr'),
      getApiKey: () => integrations.getApiKey('bazarr'),
      log: { error: vi.fn() }
    })
    const library = new BazarrLibraryIndex(bazarr)
    const notifier = createBazarrPostJobNotifier({
      integrations,
      bazarr,
      library,
      log: { warn: logWarn },
      now: () => nowMs
    })
    const sub = subscribePostJobNotifiers({
      events,
      getJob: async (id) => {
        const job = jobsById.get(id)
        if (!job) throw new Error(`missing job ${id}`)
        return job
      },
      notifiers: [notifier],
      log: { warn: logWarn }
    })
    return { sub, library }
  }

  function emitJob(id: string, outputs: string[], kind: JobKind = 'translate'): void {
    jobsById.set(id, makeJob(id, 'completed', outputs, kind))
    events.emit('jobs:progress', { id, status: 'completed', progress: { step: null } })
  }

  it('sends 1 PATCH /api/series with scan-disk for 5 episodes of the same series in a batch', async () => {
    const server = await startFakeBazarrServer({
      series: [{ sonarrSeriesId: 42, path: '/tv/Frieren', profileId: null }],
      movies: []
    })
    servers.push(server)

    await integrations.set({
      id: 'bazarr',
      enabled: true,
      url: server.url,
      apiKey: 'bz_batch_secret_key',
      pathMappings: [{ from: '/tv', to: '/data/tv' }]
    })

    const { sub } = buildBazarrSubscription()

    for (let ep = 1; ep <= 5; ep++) {
      emitJob(`ep-${ep}`, [`/data/tv/Frieren/Season 01/Frieren - S01E0${ep}.pt-BR.srt`])
      await flushMicrotasks()
      if (ep < 5) {
        await vi.advanceTimersByTimeAsync(500)
        nowMs += 500
      }
    }

    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS - 1)
    expect(server.patchRequests).toHaveLength(0)

    nowMs += 1
    await vi.advanceTimersByTimeAsync(1)
    await sub.idle()

    expect(server.patchRequests).toHaveLength(1)
    expect(server.patchRequests[0].url).toBe('/api/series')
    expect(server.patchRequests[0].headers['x-api-key']).toBe('bz_batch_secret_key')
    expect(Object.fromEntries(new URLSearchParams(server.patchRequests[0].body))).toEqual({
      seriesid: '42',
      action: 'scan-disk'
    })
    expect(server.requests.every((r) => !r.body.includes('search-missing'))).toBe(true)
    expect(server.requests.every((r) => !r.body.includes('search-wanted'))).toBe(true)
    expect(sub.getLastAttempt('bazarr')).toEqual({
      at: new Date(nowMs).toISOString(),
      ok: true,
      count: 1
    })

    sub.dispose()
  })

  it('sends 1 PATCH /api/movies with the matching radarrId for a movie subtitle', async () => {
    const server = await startFakeBazarrServer({
      series: [],
      movies: [{ radarrId: 314, path: '/movies/Akira (1988)/Akira (1988).mkv', profileId: null }]
    })
    servers.push(server)

    await integrations.set({
      id: 'bazarr',
      enabled: true,
      url: server.url,
      apiKey: 'bz_movie_secret_key',
      pathMappings: [{ from: '/movies', to: '/media/movies' }]
    })

    const { sub } = buildBazarrSubscription()

    emitJob('movie-1', ['/media/movies/Akira (1988)/Akira (1988).pt-BR.srt'])
    await flushMicrotasks()
    nowMs += POST_JOB_DEBOUNCE_MS
    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
    await sub.idle()

    expect(server.patchRequests).toHaveLength(1)
    expect(server.patchRequests[0].url).toBe('/api/movies')
    expect(Object.fromEntries(new URLSearchParams(server.patchRequests[0].body))).toEqual({
      radarrid: '314',
      action: 'scan-disk'
    })
    expect(sub.getLastAttempt('bazarr')).toEqual({
      at: new Date(nowMs).toISOString(),
      ok: true,
      count: 1
    })

    sub.dispose()
  })

  it('makes no scan calls when output files are outside Bazarr libraries', async () => {
    const server = await startFakeBazarrServer({
      series: [{ sonarrSeriesId: 10, path: '/tv/Other Show', profileId: null }],
      movies: [{ radarrId: 20, path: '/movies/Other Movie/Other Movie.mkv', profileId: null }]
    })
    servers.push(server)

    await integrations.set({
      id: 'bazarr',
      enabled: true,
      url: server.url,
      apiKey: 'bz_outside_secret_key'
    })

    const { sub } = buildBazarrSubscription()

    emitJob('outside-1', ['/downloads/standalone/video.pt-BR.srt'])
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
    await sub.idle()

    expect(server.patchRequests).toHaveLength(0)
    expect(sub.getLastAttempt('bazarr')).toBeNull()

    sub.dispose()
  })

  it('makes zero HTTP calls when Bazarr integration is disabled', async () => {
    const server = await startFakeBazarrServer({
      series: [{ sonarrSeriesId: 10, path: '/tv/Show', profileId: null }],
      movies: []
    })
    servers.push(server)

    const { sub } = buildBazarrSubscription()

    emitJob('disabled-1', ['/tv/Show/ep01.pt-BR.srt'])
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(POST_JOB_MAX_WAIT_MS)
    await sub.idle()

    expect(server.requests).toHaveLength(0)
    expect(sub.getLastAttempt('bazarr')).toBeNull()

    // Also turning off during debounce prevents any scan call.
    await integrations.set({
      id: 'bazarr',
      enabled: true,
      url: server.url,
      apiKey: 'bz_toggle_secret_key'
    })
    emitJob('disabled-2', ['/tv/Show/ep02.pt-BR.srt'])
    await flushMicrotasks()
    await integrations.set({ id: 'bazarr', enabled: false })
    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
    await sub.idle()

    expect(server.requests).toHaveLength(0)
    expect(sub.getLastAttempt('bazarr')).toBeNull()

    sub.dispose()
  })

  it('records BAZARR_HTTP in lastAttempt and emits integrations:attempt when scan-disk fails', async () => {
    const server = await startFakeBazarrServer({
      series: [{ sonarrSeriesId: 99, path: '/tv/FailShow', profileId: null }],
      movies: [],
      patchStatus: () => 502
    })
    servers.push(server)

    await integrations.set({
      id: 'bazarr',
      enabled: true,
      url: server.url,
      apiKey: 'bz_fail_secret_key'
    })

    const attempts: Array<{ id: string; ok: boolean; error?: string }> = []
    const off = events.subscribe((ev) => {
      if (ev.channel === 'integrations:attempt') {
        attempts.push({
          id: ev.payload.id,
          ok: ev.payload.attempt.ok,
          error: ev.payload.attempt.error
        })
      }
    })

    const { sub } = buildBazarrSubscription()
    emitJob('fail-1', ['/tv/FailShow/ep01.pt-BR.srt'])
    await flushMicrotasks()
    nowMs += POST_JOB_DEBOUNCE_MS
    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
    await sub.idle()

    expect(jobsById.get('fail-1')?.status).toBe('completed')
    expect(sub.getLastAttempt('bazarr')).toEqual({
      at: new Date(nowMs).toISOString(),
      ok: false,
      count: 1,
      error: 'BAZARR_HTTP'
    })
    expect(attempts).toEqual([{ id: 'bazarr', ok: false, error: 'BAZARR_HTTP' }])
    expect(logWarn).toHaveBeenCalledTimes(1)

    off()
    sub.dispose()
  })

  it('reuses cached series/movies lists across batches and reloads once on a cache miss', async () => {
    let series = [{ sonarrSeriesId: 10, path: '/tv/InitialShow', profileId: null }]
    const server = await startFakeBazarrServer({
      get series() {
        return series
      },
      movies: []
    })
    // Ensure GET /api/series reads dynamic `series` array:
    await server.close()

    const requests: RecordedBazarrRequest[] = []
    const dynamicServer = createServer((req: IncomingMessage, res: ServerResponse) => {
      const chunks: Buffer[] = []
      req.on('data', (chunk: Buffer) => chunks.push(chunk))
      req.on('end', () => {
        const recorded: RecordedBazarrRequest = {
          method: req.method ?? 'GET',
          url: req.url ?? '/',
          headers: req.headers,
          body: Buffer.concat(chunks).toString('utf8')
        }
        requests.push(recorded)
        if (recorded.method === 'GET' && recorded.url === '/api/series') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ data: series, total: series.length }))
          return
        }
        if (recorded.method === 'GET' && recorded.url === '/api/movies') {
          res.writeHead(200, { 'content-type': 'application/json' })
          res.end(JSON.stringify({ data: [], total: 0 }))
          return
        }
        if (recorded.method === 'PATCH' && recorded.url === '/api/series') {
          res.writeHead(204)
          res.end()
          return
        }
        res.writeHead(404)
        res.end()
      })
    })
    await new Promise<void>((resolve) => dynamicServer.listen(0, '127.0.0.1', () => resolve()))
    const dynUrl = `http://127.0.0.1:${(dynamicServer.address() as AddressInfo).port}`
    servers.push({ close: () => new Promise<void>((r) => dynamicServer.close(() => r())) })

    await integrations.set({
      id: 'bazarr',
      enabled: true,
      url: dynUrl,
      apiKey: 'bz_cache_key'
    })

    const { sub } = buildBazarrSubscription()

    // Batch 1: populates cache + scans series 10.
    emitJob('b1', ['/tv/InitialShow/ep01.srt'])
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
    await sub.idle()
    expect(requests.filter((r) => r.method === 'GET')).toHaveLength(2)
    expect(requests.filter((r) => r.method === 'PATCH')).toHaveLength(1)

    // Batch 2: cache hit -> 0 GETs, 1 PATCH.
    emitJob('b2', ['/tv/InitialShow/ep02.srt'])
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
    await sub.idle()
    expect(requests.filter((r) => r.method === 'GET')).toHaveLength(2)
    expect(requests.filter((r) => r.method === 'PATCH')).toHaveLength(2)

    // Batch 3: new series added in Bazarr -> after the miss cooldown, 1 reload (2 GETs) + 1 PATCH.
    await vi.advanceTimersByTimeAsync(BAZARR_MISS_RELOAD_COOLDOWN_MS)
    series = [...series, { sonarrSeriesId: 22, path: '/tv/BrandNewShow', profileId: null }]
    emitJob('b3', ['/tv/BrandNewShow/ep01.srt'])
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
    await sub.idle()
    expect(requests.filter((r) => r.method === 'GET')).toHaveLength(4)
    expect(requests.filter((r) => r.method === 'PATCH')).toHaveLength(3)
    expect(Object.fromEntries(new URLSearchParams(requests[requests.length - 1].body))).toEqual({
      seriesid: '22',
      action: 'scan-disk'
    })

    sub.dispose()
  })
})

interface RecordedArrRequest {
  method: string
  url: string
  headers: Record<string, string | string[] | undefined>
  body: string
}

async function startFakeArrServer(
  handler: (req: RecordedArrRequest, res: ServerResponse) => void
): Promise<{
  url: string
  requests: RecordedArrRequest[]
  commandRequests: RecordedArrRequest[]
  close: () => Promise<void>
}> {
  const requests: RecordedArrRequest[] = []
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const recorded: RecordedArrRequest = {
        method: req.method ?? 'GET',
        url: req.url ?? '/',
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8')
      }
      requests.push(recorded)
      handler(recorded, res)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()))
  const { port } = server.address() as AddressInfo
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    get commandRequests() {
      return requests.filter((r) => r.method === 'POST' && r.url === '/api/v3/command')
    },
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

describe('PostJobNotifier (Sonarr and Radarr with fake server & fake timers)', () => {
  let t: Awaited<ReturnType<typeof openTestDatabase>>
  let integrations: IntegrationsService
  let events: EventBus
  let jobsById: Map<string, Pick<Job, 'id' | 'kind' | 'status' | 'result'>>
  let logWarn: ReturnType<typeof vi.fn<(...data: unknown[]) => void>>
  let nowMs: number
  const servers: Array<{ close: () => Promise<void> }> = []

  beforeEach(async () => {
    vi.useFakeTimers()
    nowMs = Date.parse('2026-12-04T15:30:00.000Z')
    t = await openTestDatabase()
    const settings = new SettingsService(new SettingsRepository(t.db))
    const vault = await SecretVault.open(new SecretsRepository(t.db), null)
    integrations = new IntegrationsService(settings, vault)
    events = createEventBus()
    jobsById = new Map()
    logWarn = vi.fn<(...data: unknown[]) => void>()
  })

  afterEach(async () => {
    vi.useRealTimers()
    while (servers.length > 0) {
      await servers.pop()!.close()
    }
    t.close()
  })

  function buildArrSubscription(opts?: {
    onSeriesRescanned?: (id: number) => void
    onMovieRescanned?: (id: number) => void
  }): {
    sonarr: SonarrClient
    radarr: RadarrClient
    sub: ReturnType<typeof subscribePostJobNotifiers>
  } {
    const sonarr = new SonarrClient({
      getConfig: () => integrations.getConfig('sonarr'),
      getApiKey: () => integrations.getApiKey('sonarr'),
      log: { error: vi.fn() },
      now: () => nowMs
    })
    const radarr = new RadarrClient({
      getConfig: () => integrations.getConfig('radarr'),
      getApiKey: () => integrations.getApiKey('radarr'),
      log: { error: vi.fn() },
      now: () => nowMs
    })
    const sonarrNotifier = createSonarrPostJobNotifier({
      integrations,
      sonarr,
      onRescanned: opts?.onSeriesRescanned,
      log: { warn: logWarn },
      now: () => nowMs
    })
    const radarrNotifier = createRadarrPostJobNotifier({
      integrations,
      radarr,
      onRescanned: opts?.onMovieRescanned,
      log: { warn: logWarn },
      now: () => nowMs
    })
    const sub = subscribePostJobNotifiers({
      events,
      getJob: async (id) => {
        const job = jobsById.get(id)
        if (!job) throw new Error(`missing job ${id}`)
        return job
      },
      notifiers: [sonarrNotifier, radarrNotifier],
      log: { warn: logWarn }
    })
    return { sonarr, radarr, sub }
  }

  function emitJob(id: string, outputs: string[], kind: JobKind = 'translate'): void {
    jobsById.set(id, makeJob(id, 'completed', outputs, kind))
    events.emit('jobs:progress', { id, status: 'completed', progress: { step: null } })
  }

  it('coalesces 5 episodes of the same series into 1 RescanSeries and invalidates that series cache', async () => {
    let episodeSubs = 'eng'
    const server = await startFakeArrServer((req, res) => {
      if (req.method === 'GET' && req.url === '/api/v3/series') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify([{ id: 12, title: 'Frieren', year: 2023, path: '/tv/Frieren' }]))
        return
      }
      if (req.method === 'GET' && req.url === '/api/v3/episode?seriesId=12') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify([
            {
              id: 501,
              seriesId: 12,
              episodeFileId: 101,
              seasonNumber: 1,
              episodeNumber: 1,
              title: 'Ep 1',
              hasFile: true
            }
          ])
        )
        return
      }
      if (req.method === 'GET' && req.url === '/api/v3/episodefile?seriesId=12') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify([
            {
              id: 101,
              seriesId: 12,
              seasonNumber: 1,
              path: '/tv/Frieren/Season 01/Frieren - S01E01.mkv',
              mediaInfo: { subtitles: episodeSubs }
            }
          ])
        )
        return
      }
      if (req.method === 'POST' && req.url === '/api/v3/command') {
        episodeSubs = 'eng/por'
        res.writeHead(201, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ id: 901, name: 'RescanSeries' }))
        return
      }
      res.writeHead(404)
      res.end()
    })
    servers.push(server)

    await integrations.set({
      id: 'sonarr',
      enabled: true,
      url: server.url,
      apiKey: 'sn_batch_secret_key',
      pathMappings: [{ from: '/tv', to: '/mnt/media/tv' }]
    })

    const rescannedSeries: number[] = []
    const { sonarr, sub } = buildArrSubscription({
      onSeriesRescanned: (id) => rescannedSeries.push(id)
    })

    // Pre-warm cache for series 12 episodes & files.
    expect((await sonarr.listEpisodeFiles(12))[0]?.embeddedSubtitles).toEqual(['en'])
    await sonarr.listEpisodes(12)

    for (let ep = 1; ep <= 5; ep++) {
      emitJob(
        `ep-${ep}`,
        [`/mnt/media/tv/Frieren/Season 01/Frieren - S01E0${ep}.mkv`],
        ep === 5 ? 'mux' : 'translate'
      )
      await flushMicrotasks()
      if (ep < 5) {
        await vi.advanceTimersByTimeAsync(500)
        nowMs += 500
      }
    }

    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS - 1)
    expect(server.commandRequests).toHaveLength(0)

    nowMs += 1
    await vi.advanceTimersByTimeAsync(1)
    await sub.idle()

    expect(server.commandRequests).toHaveLength(1)
    expect(server.commandRequests[0].headers['x-api-key']).toBe('sn_batch_secret_key')
    expect(JSON.parse(server.commandRequests[0].body)).toEqual({
      name: 'RescanSeries',
      seriesId: 12
    })
    expect(rescannedSeries).toEqual([12])
    expect(sub.getLastAttempt('sonarr')).toEqual({
      at: new Date(nowMs).toISOString(),
      ok: true,
      count: 1
    })

    // Cache for series 12 was invalidated by RescanSeries, so next read sees updated mediaInfo.
    expect((await sonarr.listEpisodeFiles(12))[0]?.embeddedSubtitles).toEqual(['en', 'pt'])

    sub.dispose()
  })

  it('triggers RescanMovie for matching Radarr movie folder and invalidates the movies cache', async () => {
    let movieSubs = 'eng'
    const server = await startFakeArrServer((req, res) => {
      if (req.method === 'GET' && req.url === '/api/v3/movie') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(
          JSON.stringify([
            {
              id: 77,
              title: 'Akira',
              year: 1988,
              path: '/movies/Akira (1988)',
              hasFile: true,
              movieFile: {
                id: 301,
                path: '/movies/Akira (1988)/Akira (1988).mkv',
                mediaInfo: { subtitles: movieSubs }
              }
            }
          ])
        )
        return
      }
      if (req.method === 'POST' && req.url === '/api/v3/command') {
        movieSubs = 'eng/por'
        res.writeHead(201, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ id: 902, name: 'RescanMovie' }))
        return
      }
      res.writeHead(404)
      res.end()
    })
    servers.push(server)

    await integrations.set({
      id: 'radarr',
      enabled: true,
      url: server.url,
      apiKey: 'rd_movie_secret_key',
      pathMappings: [{ from: '/movies', to: '/mnt/media/movies' }]
    })

    const rescannedMovies: number[] = []
    const { radarr, sub } = buildArrSubscription({
      onMovieRescanned: (id) => rescannedMovies.push(id)
    })

    expect((await radarr.listMovies())[0]?.embeddedSubtitles).toEqual(['en'])

    emitJob('movie-1', ['/mnt/media/movies/Akira (1988)/Akira (1988).mkv'], 'mux')
    await flushMicrotasks()
    nowMs += POST_JOB_DEBOUNCE_MS
    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
    await sub.idle()

    expect(server.commandRequests).toHaveLength(1)
    expect(server.commandRequests[0].headers['x-api-key']).toBe('rd_movie_secret_key')
    expect(JSON.parse(server.commandRequests[0].body)).toEqual({
      name: 'RescanMovie',
      movieId: 77
    })
    expect(rescannedMovies).toEqual([77])
    expect(sub.getLastAttempt('radarr')).toEqual({
      at: new Date(nowMs).toISOString(),
      ok: true,
      count: 1
    })

    // Cache invalidated after RescanMovie -> next read fetches updated mediaInfo.
    expect((await radarr.listMovies())[0]?.embeddedSubtitles).toEqual(['en', 'pt'])

    sub.dispose()
  })

  it('makes no command calls when output files are outside Sonarr and Radarr libraries', async () => {
    const server = await startFakeArrServer((req, res) => {
      if (req.method === 'GET' && req.url === '/api/v3/series') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify([{ id: 12, title: 'Frieren', path: '/tv/Frieren' }]))
        return
      }
      if (req.method === 'GET' && req.url === '/api/v3/movie') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify([{ id: 77, title: 'Akira', path: '/movies/Akira (1988)' }]))
        return
      }
      res.writeHead(404)
      res.end()
    })
    servers.push(server)

    await integrations.set({
      id: 'sonarr',
      enabled: true,
      url: server.url,
      apiKey: 'sn_outside_key'
    })
    await integrations.set({
      id: 'radarr',
      enabled: true,
      url: server.url,
      apiKey: 'rd_outside_key'
    })

    const { sub } = buildArrSubscription()

    emitJob('outside-1', ['/downloads/standalone/video.pt-BR.srt'])
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
    await sub.idle()

    expect(server.commandRequests).toHaveLength(0)
    expect(sub.getLastAttempt('sonarr')).toBeNull()
    expect(sub.getLastAttempt('radarr')).toBeNull()

    // Second unrelated job reuses the warm cache with 0 extra HTTP requests.
    const countAfterFirst = server.requests.length
    emitJob('outside-2', ['/downloads/standalone/video2.pt-BR.srt'])
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
    await sub.idle()

    expect(server.requests).toHaveLength(countAfterFirst)
    expect(server.commandRequests).toHaveLength(0)

    sub.dispose()
  })

  it('makes zero HTTP calls when Sonarr and Radarr integrations are disabled', async () => {
    const server = await startFakeArrServer((_req, res) => {
      res.writeHead(500)
      res.end()
    })
    servers.push(server)

    const { sub } = buildArrSubscription()

    emitJob('disabled-1', ['/tv/Frieren/ep01.pt-BR.srt', '/movies/Akira (1988)/Akira.pt-BR.srt'])
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(POST_JOB_MAX_WAIT_MS)
    await sub.idle()

    expect(server.requests).toHaveLength(0)
    expect(sub.getLastAttempt('sonarr')).toBeNull()
    expect(sub.getLastAttempt('radarr')).toBeNull()

    // Turning off during the debounce window also suppresses all calls.
    await integrations.set({
      id: 'sonarr',
      enabled: true,
      url: server.url,
      apiKey: 'sn_toggle_key'
    })
    await integrations.set({
      id: 'radarr',
      enabled: true,
      url: server.url,
      apiKey: 'rd_toggle_key'
    })

    emitJob('disabled-2', ['/tv/Frieren/ep02.pt-BR.srt', '/movies/Akira (1988)/Akira.mkv'])
    await flushMicrotasks()
    await integrations.set({ id: 'sonarr', enabled: false })
    await integrations.set({ id: 'radarr', enabled: false })
    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
    await sub.idle()

    expect(server.requests).toHaveLength(0)
    expect(sub.getLastAttempt('sonarr')).toBeNull()
    expect(sub.getLastAttempt('radarr')).toBeNull()

    sub.dispose()
  })

  it('records SONARR_HTTP / RADARR_HTTP in lastAttempt on failure without affecting job status', async () => {
    const server = await startFakeArrServer((req, res) => {
      if (req.method === 'GET' && req.url === '/api/v3/series') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify([{ id: 12, title: 'Frieren', path: '/tv/Frieren' }]))
        return
      }
      if (req.method === 'GET' && req.url === '/api/v3/movie') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify([{ id: 77, title: 'Akira', path: '/movies/Akira (1988)' }]))
        return
      }
      if (req.method === 'POST' && req.url === '/api/v3/command') {
        res.writeHead(502)
        res.end()
        return
      }
      res.writeHead(404)
      res.end()
    })
    servers.push(server)

    await integrations.set({
      id: 'sonarr',
      enabled: true,
      url: server.url,
      apiKey: 'sn_fail_key'
    })
    await integrations.set({
      id: 'radarr',
      enabled: true,
      url: server.url,
      apiKey: 'rd_fail_key'
    })

    const attempts: Array<{ id: string; ok: boolean; error?: string }> = []
    const off = events.subscribe((ev) => {
      if (ev.channel === 'integrations:attempt') {
        attempts.push({
          id: ev.payload.id,
          ok: ev.payload.attempt.ok,
          error: ev.payload.attempt.error
        })
      }
    })

    const { sub } = buildArrSubscription()
    emitJob('fail-1', ['/tv/Frieren/ep01.pt-BR.srt', '/movies/Akira (1988)/Akira.pt-BR.srt'])
    await flushMicrotasks()
    nowMs += POST_JOB_DEBOUNCE_MS
    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
    await sub.idle()

    expect(jobsById.get('fail-1')?.status).toBe('completed')
    expect(sub.getLastAttempt('sonarr')).toEqual({
      at: new Date(nowMs).toISOString(),
      ok: false,
      count: 2,
      error: 'SONARR_HTTP'
    })
    expect(sub.getLastAttempt('radarr')).toEqual({
      at: new Date(nowMs).toISOString(),
      ok: false,
      count: 2,
      error: 'RADARR_HTTP'
    })
    expect(attempts).toEqual([
      { id: 'sonarr', ok: false, error: 'SONARR_HTTP' },
      { id: 'radarr', ok: false, error: 'RADARR_HTTP' }
    ])
    expect(logWarn).toHaveBeenCalledTimes(2)

    off()
    sub.dispose()
  })

  it('invalidates cached series list when RescanSeries returns 404 and rescans multiple distinct series in one batch', async () => {
    let seriesList = [
      { id: 10, title: 'Deleted Show', path: '/tv/Deleted' },
      { id: 20, title: 'Active Show', path: '/tv/Active' }
    ]
    const rescannedBodies: Array<{ name: string; seriesId: number }> = []
    const server = await startFakeArrServer((req, res) => {
      if (req.method === 'GET' && req.url === '/api/v3/series') {
        res.writeHead(200, { 'content-type': 'application/json' })
        res.end(JSON.stringify(seriesList))
        return
      }
      if (req.method === 'POST' && req.url === '/api/v3/command') {
        const body = JSON.parse(req.body) as { name: string; seriesId: number }
        rescannedBodies.push(body)
        if (body.seriesId === 10) {
          res.writeHead(404)
          res.end()
          return
        }
        res.writeHead(201, { 'content-type': 'application/json' })
        res.end(JSON.stringify({ id: 903, name: 'RescanSeries' }))
        return
      }
      res.writeHead(404)
      res.end()
    })
    servers.push(server)

    await integrations.set({
      id: 'sonarr',
      enabled: true,
      url: server.url,
      apiKey: 'sn_404_key'
    })

    const { sonarr, sub } = buildArrSubscription()

    // Batch with 2 series: 10 returns 404 (invalidates cache) and 20 still gets rescanned.
    emitJob('s-del', ['/tv/Deleted/ep01.srt'])
    emitJob('s-ok', ['/tv/Active/ep01.srt'])
    await flushMicrotasks()
    await vi.advanceTimersByTimeAsync(POST_JOB_DEBOUNCE_MS)
    await sub.idle()

    expect(rescannedBodies).toEqual([
      { name: 'RescanSeries', seriesId: 10 },
      { name: 'RescanSeries', seriesId: 20 }
    ])
    expect(sub.getLastAttempt('sonarr')).toMatchObject({ ok: false, error: 'SONARR_HTTP' })

    // Because 404 invalidated the series cache, a new listSeries() fetches fresh data.
    seriesList = [{ id: 20, title: 'Active Show', path: '/tv/Active' }]
    expect((await sonarr.listSeries()).map((s) => s.id)).toEqual([20])

    sub.dispose()
  })
})
