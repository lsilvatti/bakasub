import type { Sleep } from './llm-session'
import type { ModelInfo } from './model-catalog'

/**
 * OpenRouter rate-limit lanes. `:free` models share an account-wide cap (20 req/min plus daily
 * quota); paid models have no platform cap (429s come from upstream providers).
 */
export type RateLane = 'free' | 'paid'

export const laneOf = (m: ModelInfo): RateLane =>
  m.id.endsWith(':free') ||
  (m.pricing !== null && m.pricing.prompt === 0 && m.pricing.completion === 0)
    ? 'free'
    : 'paid'

export interface RateLimitConfig {
  /** Requests per minute in the free lane. */
  readonly freeRpm: number
  /** `null` = uncapped (concurrency + reactive backoff only). */
  readonly paidRpm: number | null
  /**
   * Max in-flight requests in the lane across all jobs (`llm.concurrency.*MaxInFlight`).
   * Omitted = uncapped. The effective limit adapts via AIMD below this cap.
   */
  readonly freeMaxInFlight?: number
  readonly paidMaxInFlight?: number
}

/** Request outcome: `throttled` = 429 or 402 in-flight budget (triggers AIMD decrease). */
export type LeaseOutcome = 'ok' | 'throttled' | 'other'

/** In-flight slot. `release` is idempotent and must be called as soon as a response or error arrives. */
export interface Lease {
  release(outcome: LeaseOutcome): void
}

/** Consecutive successes required for AIMD to increment by +1. */
export const AIMD_INCREASE_AFTER = 5
/** Idle duration after which a lane resets back to its configured cap. */
export const AIMD_IDLE_RESET_MS = 5 * 60_000

export type WaitReason = 'rate-limit' | 'cooldown' | 'backoff'
export interface WaitInfo {
  readonly reason: WaitReason
  /** Epoch ms. */
  readonly untilMs: number
}

const WINDOW_MS = 60_000

interface QueueEntry {
  /** Invoked when this entry reaches the head of the queue. */
  start(): void
}

/** Queue slot: `ready` resolves when it is this caller's turn; `leave` is idempotent and passes the turn. */
interface Turn {
  ready: Promise<void>
  leave(): void
}

interface LaneState {
  /** Timestamps of requests released within the current window. */
  sent: number[]
  cooldownUntil: number
  /**
   * Explicit FIFO wait queue. `queue[0]` holds the turn (waiting on window, cooldown, or an
   * in-flight slot); others wait in line and exit immediately if aborted.
   */
  queue: QueueEntry[]
  inFlight: number
  /** Cap read from config on the last `acquire`. */
  cap: number
  /** Effective AIMD limit; `null` = cap. */
  limit: number | null
  successes: number
  lastActivity: number
  /** Incremented on each reduction so leases from before it do not reduce again (one per burst). */
  epoch: number
  /** Callers waiting for an in-flight slot (woken on every `release`). */
  waiters: Set<() => void>
}

/**
 * Process-wide proactive rate limiter shared across all jobs: 60s sliding window per lane,
 * lane-wide cooldown after a 429, and AIMD in-flight cap (halved on `throttled`, +1 after 5
 * consecutive successes, reset to cap after 5 min idle). Config is read on every `acquire` so
 * Settings changes apply to running jobs.
 */
export class RateLimiter {
  private readonly lanes: Record<RateLane, LaneState>
  private readonly now: () => number

  constructor(
    private readonly d: {
      config: () => Promise<RateLimitConfig>
      sleep: Sleep
      now?: () => number
    }
  ) {
    this.now = d.now ?? Date.now
    const lane = (): LaneState => ({
      sent: [],
      cooldownUntil: 0,
      queue: [],
      inFlight: 0,
      cap: Infinity,
      limit: null,
      successes: 0,
      lastActivity: 0,
      epoch: 0,
      waiters: new Set()
    })
    this.lanes = { free: lane(), paid: lane() }
  }

  /**
   * Waits in FIFO order for the lane and acquires an in-flight slot. Rejects with `signal.reason`
   * if aborted (without consuming a slot). Waiting for an in-flight slot is not reported to
   * `onWait`—that is concurrency working, not OpenRouter throttling.
   */
  async acquire(
    lane: RateLane,
    o: { signal?: AbortSignal; onWait?: (w: WaitInfo) => void } = {}
  ): Promise<Lease> {
    const s = this.lanes[lane]
    if (o.signal?.aborted) throw o.signal.reason
    const turn = this.enqueue(s, o.signal)
    try {
      await turn.ready
      for (;;) {
        if (o.signal?.aborted) throw o.signal.reason
        const wait = await this.waitFor(lane)
        if (wait) {
          o.onWait?.(wait)
          await this.d.sleep(wait.untilMs - this.now(), o.signal)
          continue
        }
        if (s.inFlight >= this.effective(s)) {
          await this.slotFreed(s, o.signal)
          continue
        }
        s.sent.push(this.now())
        s.inFlight++
        s.lastActivity = this.now()
        return this.lease(s)
      }
    } finally {
      turn.leave()
    }
  }

  /**
   * Enqueues on the lane. While waiting for its turn, listens to `signal`: if aborted, leaves the
   * queue and rejects immediately without waiting for the head's 429 cooldown (up to 60s) or
   * delaying shutdown. Once at the head, cancellation is handled by `acquire`'s loop (`sleep` and
   * `slotFreed` are abortable).
   */
  private enqueue(s: LaneState, signal?: AbortSignal): Turn {
    let resolve!: () => void
    let reject!: (reason: unknown) => void
    const ready = new Promise<void>((res, rej) => {
      resolve = res
      reject = rej
    })
    const onAbort = (): void => {
      const i = s.queue.indexOf(entry)
      // Only non-head entries exit here (head detaches this listener in `start`).
      if (i > 0) s.queue.splice(i, 1)
      reject(signal?.reason)
    }
    const entry: QueueEntry = {
      start: () => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }
    }
    s.queue.push(entry)
    if (s.queue.length === 1) entry.start()
    else signal?.addEventListener('abort', onAbort, { once: true })
    return {
      ready,
      leave: () => {
        signal?.removeEventListener('abort', onAbort)
        const i = s.queue.indexOf(entry)
        if (i < 0) return
        s.queue.splice(i, 1)
        if (i === 0) s.queue[0]?.start()
      }
    }
  }

  /** Current effective in-flight limit (AIMD below cap). For UI and tests. */
  inFlightLimit(lane: RateLane): number {
    return this.effective(this.lanes[lane])
  }

  inFlight(lane: RateLane): number {
    return this.lanes[lane].inFlight
  }

  private effective(s: LaneState): number {
    return Math.min(s.cap, s.limit ?? s.cap)
  }

  private lease(s: LaneState): Lease {
    let done = false
    const epoch = s.epoch
    return {
      release: (outcome) => {
        if (done) return
        done = true
        s.inFlight--
        s.lastActivity = this.now()
        if (outcome === 'throttled') {
          s.successes = 0
          // A burst of 429s from already in-flight requests counts as a single event.
          if (epoch === s.epoch) {
            // Halve the effective limit; when uncapped (Infinity), halve what was in flight.
            const limit = this.effective(s)
            const base = Number.isFinite(limit) ? limit : s.inFlight + 1
            s.limit = Math.max(1, Math.floor(base / 2))
            s.epoch++
          }
        } else if (outcome === 'ok' && s.limit !== null && epoch === s.epoch) {
          if (++s.successes >= AIMD_INCREASE_AFTER) {
            s.successes = 0
            s.limit = s.limit + 1 >= s.cap ? null : s.limit + 1
          }
        }
        const waiters = [...s.waiters]
        s.waiters.clear()
        for (const w of waiters) w()
      }
    }
  }

  private slotFreed(s: LaneState, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      const wake = (): void => {
        signal?.removeEventListener('abort', onAbort)
        resolve()
      }
      const onAbort = (): void => {
        s.waiters.delete(wake)
        reject(signal?.reason)
      }
      s.waiters.add(wake)
      signal?.addEventListener('abort', onAbort, { once: true })
    })
  }

  /** Pauses the lane until `untilMs` (never shortens an existing longer cooldown). */
  cooldown(lane: RateLane, untilMs: number): void {
    const s = this.lanes[lane]
    s.cooldownUntil = Math.max(s.cooldownUntil, untilMs)
  }

  cooldownUntil(lane: RateLane): number | null {
    const until = this.lanes[lane].cooldownUntil
    return until > this.now() ? until : null
  }

  private async waitFor(lane: RateLane): Promise<WaitInfo | null> {
    const s = this.lanes[lane]
    const now = this.now()
    if (s.cooldownUntil > now) return { reason: 'cooldown', untilMs: s.cooldownUntil }
    const cfg = await this.d.config()
    s.cap = (lane === 'free' ? cfg.freeMaxInFlight : cfg.paidMaxInFlight) ?? Infinity
    if (s.inFlight === 0 && s.limit !== null && now - s.lastActivity > AIMD_IDLE_RESET_MS) {
      s.limit = null
      s.successes = 0
    }
    if (s.limit !== null && s.limit >= s.cap) s.limit = null
    const rpm = lane === 'free' ? cfg.freeRpm : cfg.paidRpm
    s.sent = s.sent.filter((t) => t > now - WINDOW_MS)
    if (rpm === null || s.sent.length < rpm) return null
    // A slot opens when the (len - rpm + 1)-th oldest timestamp leaves the window.
    const oldest = s.sent[s.sent.length - rpm]
    return { reason: 'rate-limit', untilMs: oldest + WINDOW_MS }
  }
}
