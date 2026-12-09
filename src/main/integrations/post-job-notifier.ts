import type {
  IntegrationId,
  IntegrationNotifyAttempt,
  Job,
  JobStatus
} from '../../shared/ipc-contract'
import { AppError } from '../errors'
import type { EventBus } from '../events/event-bus'
import { trackJobTransition } from '../jobs/job-transitions'
import { logger, type ScopedLogger } from '../logging/logger'
import type { IntegrationsService } from './integrations.service'
import { resolveRadarrMovieIds, resolveSonarrSeriesIds } from './arr-rescan'
import { bazarrAppErrorCode, BazarrError, type BazarrClient } from './bazarr-client'
import type { BazarrLibraryIndex } from './bazarr-library'
import { jellyfinAppErrorCode, JellyfinError, type JellyfinClient } from './jellyfin-client'
import { mapPath } from './path-mapping'
import { radarrAppErrorCode, RadarrError, type RadarrClient } from './radarr-client'
import { sonarrAppErrorCode, SonarrError, type SonarrClient } from './sonarr-client'

export const POST_JOB_DEBOUNCE_MS = 5_000
export const POST_JOB_MAX_WAIT_MS = 30_000
/**
 * Budget for the best-effort flush on app shutdown. The `ShutdownCoordinator` runs the job
 * disposer (5 s) before this one under an 8 s global ceiling, so 2.5 s still fits.
 */
export const POST_JOB_SHUTDOWN_FLUSH_MS = 2_500

const SUCCEEDED_STATUSES: ReadonlySet<JobStatus> = new Set(['completed', 'completed-with-warnings'])

/** Resolves `true` when `work` settles within `ms`, `false` on timeout. Never rejects. */
async function settleWithin(work: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: NodeJS.Timeout | undefined
  const deadline = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms)
    timer.unref?.()
  })
  try {
    return await Promise.race([
      work.then(
        () => true,
        () => true
      ),
      deadline
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** Pluggable destination for coalesced post-job notifications (Jellyfin, Sonarr/Radarr, Bazarr). */
export interface PostJobTarget<T = string> {
  readonly id: IntegrationId
  /** Returns `true` only when the integration is enabled and configured enough to accumulate. */
  isActive(): Promise<boolean>
  /**
   * Sends the deduplicated batch for the current window.
   * Return `0` when nothing matched an external item so no attempt is recorded.
   * Throw to record a failed attempt.
   */
  notify(items: readonly T[], signal: AbortSignal): Promise<number | void>
}

export interface PostJobNotifierOptions<T = string> {
  target: PostJobTarget<T>
  debounceMs?: number
  maxWaitMs?: number
  /** Deduplication key per item. Defaults to `String(item)`. */
  keyOf?: (item: T) => string
  /** Extracts a stable error code when `target.notify` throws. */
  errorCode?: (err: unknown) => string
  log?: Pick<ScopedLogger, 'warn'>
  now?: () => number
}

function defaultErrorCode(err: unknown): string {
  if (err instanceof AppError) return err.code
  if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
    return err.code
  }
  return 'INTERNAL'
}

/**
 * Coalesces post-job notifications per pluggable target using a trailing debounce (~5 s)
 * bounded by a max-wait ceiling (~30 s), deduplicating repeated items in memory.
 * Failures are logged and stored in `getLastAttempt()` without retry queues or job impact.
 */
export class PostJobNotifier<T = string> {
  private readonly debounceMs: number
  private readonly maxWaitMs: number
  private readonly keyOf: (item: T) => string
  private readonly errorCode: (err: unknown) => string
  private readonly log: Pick<ScopedLogger, 'warn'>
  private readonly now: () => number

  private readonly pending = new Map<string, T>()
  private readonly inFlightControllers = new Set<AbortController>()
  private readonly attemptListeners = new Set<(attempt: IntegrationNotifyAttempt) => void>()
  private enqueueChain: Promise<void> = Promise.resolve()

  private debounceTimer: NodeJS.Timeout | null = null
  private maxWaitTimer: NodeJS.Timeout | null = null
  private lastAttempt: IntegrationNotifyAttempt | null = null
  /** Single drain loop: `flush()` never runs concurrently on one instance. */
  private flushing: Promise<void> | null = null
  private flushRequested = false
  /** Set by `flushAndDispose`: no new items are accepted, already queued ones still land. */
  private closing = false
  private disposed = false

  constructor(private readonly o: PostJobNotifierOptions<T>) {
    this.debounceMs = o.debounceMs ?? POST_JOB_DEBOUNCE_MS
    this.maxWaitMs = o.maxWaitMs ?? POST_JOB_MAX_WAIT_MS
    this.keyOf = o.keyOf ?? ((item) => String(item))
    this.errorCode = o.errorCode ?? defaultErrorCode
    this.log = o.log ?? logger.http
    this.now = o.now ?? Date.now
  }

  get id(): IntegrationId {
    return this.o.target.id
  }

  getLastAttempt(): IntegrationNotifyAttempt | null {
    return this.lastAttempt ? { ...this.lastAttempt } : null
  }

  onAttempt(listener: (attempt: IntegrationNotifyAttempt) => void): () => void {
    this.attemptListeners.add(listener)
    return () => this.attemptListeners.delete(listener)
  }

  enqueue(items: readonly T[]): Promise<void> {
    if (this.disposed || this.closing) return Promise.resolve()
    const valid = items.filter((item) => this.keyOf(item).length > 0)
    if (valid.length === 0) return Promise.resolve()

    const task = this.enqueueChain
      .then(() => this.enqueueBatch(valid))
      .catch((err: unknown) => {
        if (!this.disposed) this.log.warn(`post-job enqueue failed (${this.id})`, err)
      })
    this.enqueueChain = task
    return task
  }

  /** Test helper: resolves once all queued `enqueue` and in-flight `flush` calls have settled. */
  async idle(): Promise<void> {
    await this.enqueueChain
    while (this.flushing) {
      await this.flushing
    }
  }

  /**
   * Best-effort shutdown: stops accepting items, waits for queued `enqueue` calls, sends what is
   * still pending in the debounce window right away and then disposes. Bounded by `timeoutMs`;
   * whatever is still in flight at the deadline is aborted. In memory only, nothing is persisted.
   */
  async flushAndDispose(timeoutMs = POST_JOB_SHUTDOWN_FLUSH_MS): Promise<void> {
    if (this.disposed) return
    this.closing = true
    const work = (async () => {
      await this.enqueueChain
      this.clearTimers()
      while (!this.disposed && (this.pending.size > 0 || this.flushing)) {
        await (this.pending.size > 0 ? this.requestFlush() : this.flushing)
      }
    })()
    const settled = await settleWithin(work, timeoutMs)
    if (!settled && this.pending.size + this.inFlightControllers.size > 0) {
      this.log.warn(`post-job flush on shutdown timed out after ${timeoutMs} ms (${this.id})`)
    }
    this.dispose()
  }

  /** Synchronously discards pending items, clears timers and aborts in-flight requests. */
  dispose(): void {
    this.disposed = true
    this.clearTimers()
    this.pending.clear()
    for (const controller of this.inFlightControllers) {
      controller.abort()
    }
    this.inFlightControllers.clear()
    this.attemptListeners.clear()
  }

  private async enqueueBatch(items: readonly T[]): Promise<void> {
    if (this.disposed) return
    const active = await this.o.target.isActive()
    if (!active || this.disposed) return

    for (const item of items) {
      const key = this.keyOf(item)
      if (!this.pending.has(key)) {
        this.pending.set(key, item)
      }
    }
    // While closing, `flushAndDispose` sends the batch itself: no debounce timers.
    if (!this.closing) this.scheduleFlush()
  }

  private scheduleFlush(): void {
    if (this.disposed || this.pending.size === 0) return

    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
    }
    this.debounceTimer = setTimeout(() => {
      this.debounceTimer = null
      void this.requestFlush()
    }, this.debounceMs)
    this.debounceTimer.unref?.()

    if (!this.maxWaitTimer) {
      this.maxWaitTimer = setTimeout(() => {
        this.maxWaitTimer = null
        void this.requestFlush()
      }, this.maxWaitMs)
      this.maxWaitTimer.unref?.()
    }
  }

  private clearTimers(): void {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    if (this.maxWaitTimer) {
      clearTimeout(this.maxWaitTimer)
      this.maxWaitTimer = null
    }
  }

  /**
   * Asks for a flush. Calls made while one runs are coalesced into one more pass after it, so
   * `lastAttempt` is always written in send order and no two batches are in flight together.
   */
  private requestFlush(): Promise<void> {
    this.flushRequested = true
    this.flushing ??= this.drainFlushes()
    return this.flushing
  }

  private async drainFlushes(): Promise<void> {
    // Yield once so `this.flushing` is assigned before the `finally` below can clear it.
    await Promise.resolve()
    try {
      while (this.flushRequested && !this.disposed) {
        this.flushRequested = false
        try {
          await this.flush()
        } catch (err) {
          if (!this.disposed) this.log.warn(`post-job flush failed (${this.id})`, err)
        }
      }
    } finally {
      this.flushRequested = false
      this.flushing = null
    }
  }

  private async flush(): Promise<void> {
    this.clearTimers()
    if (this.disposed || this.pending.size === 0) return

    const batch = [...this.pending.values()]
    this.pending.clear()

    const active = await this.o.target.isActive().catch(() => false)
    if (!active || this.disposed) return

    const controller = new AbortController()
    this.inFlightControllers.add(controller)

    try {
      const notifiedCount = await this.o.target.notify(batch, controller.signal)
      if (this.disposed || controller.signal.aborted) return
      const count = notifiedCount === undefined ? batch.length : notifiedCount
      if (count <= 0) return
      this.recordAttempt({
        at: new Date(this.now()).toISOString(),
        ok: true,
        count
      })
    } catch (err) {
      if (this.disposed || controller.signal.aborted) return
      const code = this.errorCode(err)
      this.log.warn(`post-job notify failed (${this.id}): ${code}`)
      this.recordAttempt({
        at: new Date(this.now()).toISOString(),
        ok: false,
        count: batch.length,
        error: code
      })
    } finally {
      this.inFlightControllers.delete(controller)
    }
  }

  private recordAttempt(attempt: IntegrationNotifyAttempt): void {
    this.lastAttempt = attempt
    for (const listener of this.attemptListeners) {
      listener({ ...attempt })
    }
  }
}

export interface JellyfinPostJobOptions {
  integrations: Pick<IntegrationsService, 'get' | 'getConfig'>
  jellyfin: Pick<JellyfinClient, 'notifyPathsUpdated'>
  debounceMs?: number
  maxWaitMs?: number
  log?: Pick<ScopedLogger, 'warn'>
  now?: () => number
}

/** Creates the Jellyfin post-job notifier that maps BakaSub output paths and calls `notifyPathsUpdated`. */
export function createJellyfinPostJobNotifier(o: JellyfinPostJobOptions): PostJobNotifier<string> {
  return new PostJobNotifier<string>({
    target: {
      id: 'jellyfin',
      isActive: async () => {
        const state = await o.integrations.get('jellyfin')
        return state.enabled && state.hasKey
      },
      notify: async (paths, signal) => {
        const config = await o.integrations.getConfig('jellyfin')
        if (!config.enabled) return 0
        const mapped = [
          ...new Set(paths.map((p) => mapPath(p, config.pathMappings)).filter((p) => p.length > 0))
        ]
        if (mapped.length === 0) return 0
        await o.jellyfin.notifyPathsUpdated(mapped, signal)
        return mapped.length
      }
    },
    debounceMs: o.debounceMs,
    maxWaitMs: o.maxWaitMs,
    errorCode: (err) =>
      err instanceof JellyfinError ? jellyfinAppErrorCode(err) : defaultErrorCode(err),
    log: o.log,
    now: o.now
  })
}

export interface BazarrPostJobOptions {
  integrations: Pick<IntegrationsService, 'get' | 'getConfig'>
  bazarr: Pick<BazarrClient, 'scanSeries' | 'scanMovie'>
  library: Pick<BazarrLibraryIndex, 'resolvePaths' | 'invalidate'>
  debounceMs?: number
  maxWaitMs?: number
  log?: Pick<ScopedLogger, 'warn'>
  now?: () => number
}

/**
 * Creates the Bazarr post-job notifier that resolves BakaSub output paths against
 * Bazarr's in-memory series/movie index and triggers one `scan-disk` per affected item.
 */
export function createBazarrPostJobNotifier(o: BazarrPostJobOptions): PostJobNotifier<string> {
  return new PostJobNotifier<string>({
    target: {
      id: 'bazarr',
      isActive: async () => {
        const state = await o.integrations.get('bazarr')
        return state.enabled && state.hasKey
      },
      notify: async (paths, signal) => {
        const config = await o.integrations.getConfig('bazarr')
        if (!config.enabled) return 0
        const targets = await o.library.resolvePaths(paths, config, signal)
        if (targets.length === 0) return 0

        let deferredError: unknown = null
        for (const target of targets) {
          try {
            if (target.kind === 'series') {
              await o.bazarr.scanSeries(target.id, signal)
            } else {
              await o.bazarr.scanMovie(target.id, signal)
            }
          } catch (err) {
            if (err instanceof BazarrError && err.status === 404) {
              o.library.invalidate()
              deferredError ??= err
              continue
            }
            throw err
          }
        }
        if (deferredError) throw deferredError
        return targets.length
      }
    },
    debounceMs: o.debounceMs,
    maxWaitMs: o.maxWaitMs,
    errorCode: (err) =>
      err instanceof BazarrError ? bazarrAppErrorCode(err) : defaultErrorCode(err),
    log: o.log,
    now: o.now
  })
}

function createArrPostJobNotifier<TItem>(o: {
  id: IntegrationId
  integrations: Pick<IntegrationsService, 'get' | 'getConfig'>
  listItems: (signal: AbortSignal) => Promise<TItem[]>
  resolveIds: (paths: readonly string[], items: readonly TItem[]) => number[]
  rescanItem: (id: number, signal: AbortSignal) => Promise<void>
  invalidateAll: () => void
  isDisabledError: (err: unknown) => boolean
  isNotFoundError: (err: unknown) => boolean
  errorCode: (err: unknown) => string
  onRescanned?: (id: number) => void
  debounceMs?: number
  maxWaitMs?: number
  log?: Pick<ScopedLogger, 'warn'>
  now?: () => number
}): PostJobNotifier<string> {
  return new PostJobNotifier<string>({
    target: {
      id: o.id,
      isActive: async () => {
        const state = await o.integrations.get(o.id)
        return state.enabled && state.hasKey
      },
      notify: async (paths, signal) => {
        const config = await o.integrations.getConfig(o.id)
        if (!config.enabled) return 0

        let items: TItem[]
        try {
          items = await o.listItems(signal)
        } catch (err) {
          if (o.isDisabledError(err)) return 0
          throw err
        }

        const ids = o.resolveIds(paths, items)
        if (ids.length === 0) return 0

        let deferredError: unknown = null
        for (const id of ids) {
          try {
            await o.rescanItem(id, signal)
            o.onRescanned?.(id)
          } catch (err) {
            if (o.isDisabledError(err)) return 0
            if (o.isNotFoundError(err)) {
              o.invalidateAll()
              deferredError ??= err
              continue
            }
            throw err
          }
        }
        if (deferredError) throw deferredError
        return ids.length
      }
    },
    debounceMs: o.debounceMs,
    maxWaitMs: o.maxWaitMs,
    errorCode: o.errorCode,
    log: o.log,
    now: o.now
  })
}

export interface SonarrPostJobOptions {
  integrations: Pick<IntegrationsService, 'get' | 'getConfig'>
  sonarr: Pick<SonarrClient, 'listSeries' | 'rescanSeries' | 'invalidate'>
  onRescanned?: (seriesId: number) => void
  debounceMs?: number
  maxWaitMs?: number
  log?: Pick<ScopedLogger, 'warn'>
  now?: () => number
}

/**
 * Creates the Sonarr post-job notifier that resolves BakaSub output paths against cached
 * Sonarr series folders and triggers one `RescanSeries` command per affected series.
 */
export function createSonarrPostJobNotifier(o: SonarrPostJobOptions): PostJobNotifier<string> {
  return createArrPostJobNotifier({
    id: 'sonarr',
    integrations: o.integrations,
    listItems: (signal) => o.sonarr.listSeries(signal),
    resolveIds: resolveSonarrSeriesIds,
    rescanItem: (seriesId, signal) => o.sonarr.rescanSeries(seriesId, signal),
    invalidateAll: () => o.sonarr.invalidate(),
    isDisabledError: (err) => err instanceof SonarrError && err.code === 'DISABLED',
    isNotFoundError: (err) => err instanceof SonarrError && err.status === 404,
    errorCode: (err) =>
      err instanceof SonarrError ? sonarrAppErrorCode(err) : defaultErrorCode(err),
    onRescanned: o.onRescanned,
    debounceMs: o.debounceMs,
    maxWaitMs: o.maxWaitMs,
    log: o.log,
    now: o.now
  })
}

export interface RadarrPostJobOptions {
  integrations: Pick<IntegrationsService, 'get' | 'getConfig'>
  radarr: Pick<RadarrClient, 'listMovies' | 'rescanMovie' | 'invalidate'>
  onRescanned?: (movieId: number) => void
  debounceMs?: number
  maxWaitMs?: number
  log?: Pick<ScopedLogger, 'warn'>
  now?: () => number
}

/**
 * Creates the Radarr post-job notifier that resolves BakaSub output paths against cached
 * Radarr movie folders and triggers one `RescanMovie` command per affected movie.
 */
export function createRadarrPostJobNotifier(o: RadarrPostJobOptions): PostJobNotifier<string> {
  return createArrPostJobNotifier({
    id: 'radarr',
    integrations: o.integrations,
    listItems: (signal) => o.radarr.listMovies(signal),
    resolveIds: resolveRadarrMovieIds,
    rescanItem: (movieId, signal) => o.radarr.rescanMovie(movieId, signal),
    invalidateAll: () => o.radarr.invalidate(),
    isDisabledError: (err) => err instanceof RadarrError && err.code === 'DISABLED',
    isNotFoundError: (err) => err instanceof RadarrError && err.status === 404,
    errorCode: (err) =>
      err instanceof RadarrError ? radarrAppErrorCode(err) : defaultErrorCode(err),
    onRescanned: o.onRescanned,
    debounceMs: o.debounceMs,
    maxWaitMs: o.maxWaitMs,
    log: o.log,
    now: o.now
  })
}

export interface PostJobSubscription {
  getLastAttempt(id: IntegrationId): IntegrationNotifyAttempt | null
  /** Test helper: waits until all pending event lookups and flushes settle. */
  idle(): Promise<void>
  /** Hard stop: drops pending items and aborts in-flight requests. */
  dispose(): void
  /**
   * Shutdown path: stops listening, lets queued job lookups finish and sends pending items
   * best-effort before disposing, all within `timeoutMs`.
   */
  flushAndDispose(timeoutMs?: number): Promise<void>
}

/**
 * Listens to `jobs:progress` on the `EventBus` and feeds written output paths from succeeded
 * jobs (`completed` / `completed-with-warnings`) to all registered post-job notifiers.
 */
export function subscribePostJobNotifiers(o: {
  events: Pick<EventBus, 'subscribe'> & Partial<Pick<EventBus, 'emit'>>
  getJob: (id: string) => Promise<Pick<Job, 'id' | 'result'>>
  notifiers: readonly PostJobNotifier<string>[]
  log?: Pick<ScopedLogger, 'warn'>
}): PostJobSubscription {
  const log = o.log ?? logger.jobs
  const byId = new Map<IntegrationId, PostJobNotifier<string>>(o.notifiers.map((n) => [n.id, n]))
  const lastStatus = new Map<string, JobStatus>()
  let chain: Promise<void> = Promise.resolve()
  let disposed = false
  let closing = false

  const unsubAttempts = o.notifiers.map((n) =>
    n.onAttempt((attempt) => {
      if (!disposed) o.events.emit?.('integrations:attempt', { id: n.id, attempt })
    })
  )

  const unsubscribe = o.events.subscribe((event) => {
    if (disposed || closing || event.channel !== 'jobs:progress') return
    const { id, status, restored } = event.payload
    if (!trackJobTransition(lastStatus, id, status)) return
    if (restored || !SUCCEEDED_STATUSES.has(status)) return

    chain = chain
      .then(async () => {
        if (disposed) return
        const job = await o.getJob(id)
        if (disposed) return
        const outputs = job.result?.outputs.filter((p) => p.length > 0) ?? []
        if (outputs.length === 0) return
        await Promise.allSettled(o.notifiers.map((n) => n.enqueue(outputs)))
      })
      .catch((err: unknown) => {
        if (!disposed) log.warn(`post-job lookup failed for ${id}`, err)
      })
  })

  const dispose = (): void => {
    if (disposed) return
    disposed = true
    unsubscribe()
    for (const off of unsubAttempts) off()
    for (const n of o.notifiers) {
      n.dispose()
    }
  }

  return {
    getLastAttempt: (id) => byId.get(id)?.getLastAttempt() ?? null,
    idle: async () => {
      await chain
      await Promise.all(o.notifiers.map((n) => n.idle()))
    },
    dispose,
    flushAndDispose: async (timeoutMs = POST_JOB_SHUTDOWN_FLUSH_MS) => {
      if (disposed || closing) return
      closing = true
      unsubscribe()
      // One budget for both phases: lookups of jobs that already completed, then the sends.
      const work = (async () => {
        await chain
        await Promise.allSettled(o.notifiers.map((n) => n.flushAndDispose(timeoutMs)))
      })()
      await settleWithin(work, timeoutMs)
      dispose()
    }
  }
}
