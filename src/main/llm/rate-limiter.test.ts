import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { realSleep } from './llm-session'
import type { ModelInfo } from './model-catalog'
import { laneOf, RateLimiter, type RateLimitConfig } from './rate-limiter'

const model = (id: string, pricing: ModelInfo['pricing']): ModelInfo => ({
  id,
  name: id,
  contextLength: null,
  maxCompletionTokens: null,
  isModerated: false,
  pricing,
  structuredOutputs: false,
  responseFormat: false
})

/** Virtual clock: `sleep` advances time immediately without real timers. */
function clock(): {
  now: () => number
  sleep: (ms: number, signal?: AbortSignal) => Promise<void>
  slept: number[]
} {
  let t = 1_000_000
  const slept: number[] = []
  return {
    now: () => t,
    slept,
    sleep: async (ms, signal) => {
      if (signal?.aborted) throw signal.reason
      slept.push(ms)
      t += ms
    }
  }
}

const limiter = (
  config: Partial<RateLimitConfig>,
  c = clock()
): { l: RateLimiter; c: ReturnType<typeof clock> } => ({
  c,
  l: new RateLimiter({
    config: async () => ({ freeRpm: 20, paidRpm: null, ...config }),
    now: c.now,
    sleep: c.sleep
  })
})

describe('laneOf', () => {
  it('":free" variants and zero-priced models are free; everything else is paid', () => {
    expect(laneOf(model('a/b:free', { prompt: 0.1, completion: 0.1 }))).toBe('free')
    expect(laneOf(model('a/b', { prompt: 0, completion: 0 }))).toBe('free')
    expect(laneOf(model('a/b', { prompt: 1e-6, completion: 2e-6 }))).toBe('paid')
    // Dynamic pricing (routers): may be paid.
    expect(laneOf(model('openrouter/auto', null))).toBe('paid')
  })
})

describe('RateLimiter', () => {
  it('lets `rpm` requests through, then waits until the oldest leaves the 60 s window', async () => {
    const { l, c } = limiter({ freeRpm: 3 })
    for (let i = 0; i < 3; i++) await l.acquire('free')
    expect(c.slept).toEqual([])
    await l.acquire('free')
    expect(c.slept).toEqual([60_000])
  })

  it('spaces requests across the window, not in bursts after the first minute', async () => {
    const { l, c } = limiter({ freeRpm: 2 })
    await l.acquire('free')
    c.slept.length = 0
    await c.sleep(10_000)
    await l.acquire('free')
    await l.acquire('free')
    // 1st request leaves the window at t0+60s; now is t0+10s.
    expect(c.slept).toEqual([10_000, 50_000])
  })

  it('paid lane has no cap by default, and honours paidRpm when set', async () => {
    const a = limiter({})
    for (let i = 0; i < 100; i++) await a.l.acquire('paid')
    expect(a.c.slept).toEqual([])
    const b = limiter({ paidRpm: 1 })
    await b.l.acquire('paid')
    await b.l.acquire('paid')
    expect(b.c.slept).toEqual([60_000])
  })

  it('lanes are independent', async () => {
    const { l, c } = limiter({ freeRpm: 1 })
    await l.acquire('free')
    await l.acquire('paid')
    expect(c.slept).toEqual([])
  })

  it('cooldown pauses the whole lane, and reports why it waited', async () => {
    const { l, c } = limiter({})
    l.cooldown('free', c.now() + 15_000)
    const onWait = vi.fn()
    await l.acquire('free', { onWait })
    expect(c.slept).toEqual([15_000])
    expect(onWait).toHaveBeenCalledWith({ reason: 'cooldown', untilMs: c.now() })
    expect(l.cooldownUntil('free')).toBeNull()
  })

  it('a later cooldown never shortens an earlier one', async () => {
    const { l, c } = limiter({})
    l.cooldown('free', c.now() + 30_000)
    l.cooldown('free', c.now() + 5_000)
    expect(l.cooldownUntil('free')).toBe(c.now() + 30_000)
  })

  it('reports "rate-limit" when waiting for the window', async () => {
    const { l } = limiter({ freeRpm: 1 })
    await l.acquire('free')
    const onWait = vi.fn()
    await l.acquire('free', { onWait })
    expect(onWait).toHaveBeenCalledWith(expect.objectContaining({ reason: 'rate-limit' }))
  })

  it('reads the config on every acquire (changes apply to running jobs)', async () => {
    let rpm = 1
    const c = clock()
    const l = new RateLimiter({
      config: async () => ({ freeRpm: rpm, paidRpm: null }),
      now: c.now,
      sleep: c.sleep
    })
    await l.acquire('free')
    rpm = 5
    await l.acquire('free')
    expect(c.slept).toEqual([])
  })

  it('an aborted wait rejects and does not consume a slot', async () => {
    const { l, c } = limiter({ freeRpm: 1 })
    await l.acquire('free')
    const ac = new AbortController()
    ac.abort(new Error('stop'))
    await expect(l.acquire('free', { signal: ac.signal })).rejects.toThrow('stop')
    await c.sleep(60_000)
    c.slept.length = 0
    await l.acquire('free')
    expect(c.slept).toEqual([])
  })

  it('concurrent acquirers are served in order, sharing the window', async () => {
    const { l, c } = limiter({ freeRpm: 2 })
    const order: number[] = []
    await Promise.all([1, 2, 3, 4].map((n) => l.acquire('free').then(() => order.push(n))))
    expect(order).toEqual([1, 2, 3, 4])
    expect(c.slept.reduce((a, b) => a + b, 0)).toBe(60_000)
  })
})

describe('RateLimiter: in-flight requests + AIMD', () => {
  const tick = (): Promise<void> => new Promise((r) => setTimeout(r, 0))

  it('queues requests beyond the in-flight cap and releases them in FIFO order', async () => {
    const { l } = limiter({ paidMaxInFlight: 2 })
    const a = await l.acquire('paid')
    await l.acquire('paid')
    const order: number[] = []
    const third = l.acquire('paid').then((x) => (order.push(3), x))
    const fourth = l.acquire('paid').then((x) => (order.push(4), x))
    await tick()
    expect(order).toEqual([])
    expect(l.inFlight('paid')).toBe(2)
    a.release('ok')
    a.release('ok') // idempotent
    ;(await third).release('ok')
    await fourth
    expect(order).toEqual([3, 4])
    expect(l.inFlight('paid')).toBe(2)
  })

  it('halves in-flight limit on throttle and increases by +1 after 5 consecutive successes up to the cap', async () => {
    const { l } = limiter({ paidMaxInFlight: 8 })
    const leases = await Promise.all(Array.from({ length: 8 }, () => l.acquire('paid')))
    leases[0].release('throttled')
    expect(l.inFlightLimit('paid')).toBe(4)
    for (const x of leases.slice(1)) x.release('other')
    for (let i = 0; i < 5; i++) (await l.acquire('paid')).release('ok')
    expect(l.inFlightLimit('paid')).toBe(5)
    for (let i = 0; i < 15; i++) (await l.acquire('paid')).release('ok')
    expect(l.inFlightLimit('paid')).toBe(8)
  })

  it('reduces limit only once for a burst of 429s from already in-flight requests', async () => {
    const { l } = limiter({ paidMaxInFlight: 8 })
    const burst = await Promise.all(Array.from({ length: 8 }, () => l.acquire('paid')))
    for (const x of burst) x.release('throttled')
    expect(l.inFlightLimit('paid')).toBe(4)
    // A 429 after the reduction (new lease) counts as a new event.
    ;(await l.acquire('paid')).release('throttled')
    expect(l.inFlightLimit('paid')).toBe(2)
  })

  it('still throttles to half of current in-flight count when no cap is configured', async () => {
    const { l } = limiter({})
    const leases = await Promise.all(Array.from({ length: 6 }, () => l.acquire('paid')))
    leases[5].release('throttled')
    expect(l.inFlightLimit('paid')).toBe(3)
    expect(l.inFlightLimit('free')).toBe(Infinity)
  })

  it('restores cap after 5 minutes of inactivity', async () => {
    const { l, c } = limiter({ paidMaxInFlight: 8 })
    const leases = await Promise.all(Array.from({ length: 4 }, () => l.acquire('paid')))
    for (const x of leases) x.release('throttled')
    expect(l.inFlightLimit('paid')).toBe(4)
    await c.sleep(5 * 60_000 + 1)
    ;(await l.acquire('paid')).release('ok')
    expect(l.inFlightLimit('paid')).toBe(8)
  })

  it('aborting while waiting for a slot does not consume a slot or stall the queue', async () => {
    const { l } = limiter({ freeMaxInFlight: 1 })
    const a = await l.acquire('free')
    const ac = new AbortController()
    const waiting = l.acquire('free', { signal: ac.signal })
    await tick()
    ac.abort(new Error('stop'))
    await expect(waiting).rejects.toThrow('stop')
    a.release('ok')
    const b = await l.acquire('free')
    expect(l.inFlight('free')).toBe(1)
    b.release('ok')
  })

  it('does not report waiting for an in-flight slot as an OpenRouter wait', async () => {
    const { l } = limiter({ paidMaxInFlight: 1 })
    const a = await l.acquire('paid')
    const onWait = vi.fn()
    const b = l.acquire('paid', { onWait })
    await tick()
    a.release('ok')
    await b
    expect(onWait).not.toHaveBeenCalled()
  })
})

describe('RateLimiter: queue cancellation during 429 cooldown (fake timers)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** Real `sleep` (setTimeout) under fake timers: only advances via `advanceTimersByTime`. */
  const fakeLimiter = (config: Partial<RateLimitConfig> = {}): RateLimiter =>
    new RateLimiter({
      config: async () => ({ freeRpm: 20, paidRpm: null, ...config }),
      sleep: realSleep,
      now: () => Date.now()
    })

  /** Records when (fake clock) each promise settles without leaving unhandled rejections. */
  const track = <T>(p: Promise<T>): { settledAt: () => number | null; result: Promise<T> } => {
    let at: number | null = null
    const result = p.finally(() => (at = Date.now()))
    result.catch(() => undefined)
    return { settledAt: () => at, result }
  }

  it('rejects a queued waiter immediately on abort without waiting for cooldown', async () => {
    const l = fakeLimiter()
    l.cooldown('free', Date.now() + 60_000)
    const head = track(l.acquire('free'))
    const ac = new AbortController()
    const queued = track(l.acquire('free', { signal: ac.signal }))
    await vi.advanceTimersByTimeAsync(1_000)
    ac.abort(new DOMException('cancelado', 'AbortError'))
    await vi.advanceTimersByTimeAsync(0)
    await expect(queued.result).rejects.toMatchObject({ name: 'AbortError' })
    expect(queued.settledAt()).toBe(1_001_000)
    expect(head.settledAt()).toBeNull()
    await vi.advanceTimersByTimeAsync(59_000)
    await head.result
    expect(head.settledAt()).toBe(1_060_000)
    expect(l.inFlight('free')).toBe(1)
  })

  it('rejects head immediately on abort mid-cooldown while next waiter inherits the slot and respects cooldown', async () => {
    const l = fakeLimiter()
    l.cooldown('free', Date.now() + 60_000)
    const ac = new AbortController()
    const head = track(l.acquire('free', { signal: ac.signal }))
    const next = track(l.acquire('free'))
    await vi.advanceTimersByTimeAsync(10_000)
    ac.abort(new DOMException('cancelado', 'AbortError'))
    await vi.advanceTimersByTimeAsync(0)
    await expect(head.result).rejects.toMatchObject({ name: 'AbortError' })
    expect(head.settledAt()).toBe(1_010_000)
    await vi.advanceTimersByTimeAsync(49_999)
    expect(next.settledAt()).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    await next.result
    expect(next.settledAt()).toBe(1_060_000)
    expect(l.inFlight('free')).toBe(1)
  })

  it('aborting a middle waiter preserves FIFO order and RPM pacing for remaining waiters', async () => {
    const l = fakeLimiter({ freeRpm: 1 })
    l.cooldown('free', Date.now() + 30_000)
    const order: string[] = []
    const ac = new AbortController()
    const a = track(l.acquire('free').then(() => order.push('a')))
    const b = track(l.acquire('free', { signal: ac.signal }).then(() => order.push('b')))
    const c = track(l.acquire('free').then(() => order.push('c')))
    await vi.advanceTimersByTimeAsync(5_000)
    ac.abort(new DOMException('cancelado', 'AbortError'))
    await vi.advanceTimersByTimeAsync(0)
    await expect(b.result).rejects.toMatchObject({ name: 'AbortError' })
    expect(b.settledAt()).toBe(1_005_000)
    await vi.advanceTimersByTimeAsync(25_000)
    await a.result
    expect(a.settledAt()).toBe(1_030_000)
    // rpm = 1: next request enters only once `a` leaves the 60s window.
    await vi.advanceTimersByTimeAsync(59_999)
    expect(c.settledAt()).toBeNull()
    await vi.advanceTimersByTimeAsync(1)
    await c.result
    expect(c.settledAt()).toBe(1_090_000)
    expect(order).toEqual(['a', 'c'])
  })

  it('rejects an already-aborted signal without queuing or delaying subsequent callers', async () => {
    const l = fakeLimiter()
    const ac = new AbortController()
    ac.abort(new DOMException('cancelado', 'AbortError'))
    await expect(l.acquire('free', { signal: ac.signal })).rejects.toMatchObject({
      name: 'AbortError'
    })
    const lease = await l.acquire('free')
    expect(l.inFlight('free')).toBe(1)
    lease.release('ok')
  })
})
