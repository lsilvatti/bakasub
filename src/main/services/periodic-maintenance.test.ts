import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { PeriodicMaintenance, type MaintenanceTask } from './periodic-maintenance'

const HOUR = 60 * 60_000
let busy: boolean
let calls: string[]
let log: {
  info: ReturnType<typeof vi.fn<(m: string) => void>>
  warn: ReturnType<typeof vi.fn<(m: string, e?: unknown) => void>>
}

const task = (name: string, run: () => Promise<unknown> = async () => 0): MaintenanceTask => ({
  name,
  run: () => {
    calls.push(name)
    return run()
  }
})
const make = (tasks: MaintenanceTask[]): PeriodicMaintenance =>
  new PeriodicMaintenance({
    tasks,
    isBusy: () => busy,
    firstDelayMs: 10 * 60_000,
    intervalMs: 24 * HOUR,
    retryMs: HOUR,
    log
  })

beforeEach(() => {
  vi.useFakeTimers()
  busy = false
  calls = []
  log = { info: vi.fn<(m: string) => void>(), warn: vi.fn<(m: string, e?: unknown) => void>() }
})
afterEach(() => vi.useRealTimers())

describe('PeriodicMaintenance', () => {
  it('runs after initial delay and on each interval with an unreffed timer', async () => {
    const unref = vi.spyOn(globalThis, 'setTimeout')
    const m = make([task('a'), task('b')])
    m.start()
    expect(unref.mock.results.at(-1)?.value.hasRef()).toBe(false)
    await vi.advanceTimersByTimeAsync(10 * 60_000 - 1)
    expect(calls).toEqual([])
    await vi.advanceTimersByTimeAsync(1)
    expect(calls).toEqual(['a', 'b'])
    await vi.advanceTimersByTimeAsync(24 * HOUR)
    expect(calls).toEqual(['a', 'b', 'a', 'b'])
    await m.dispose()
    unref.mockRestore()
  })

  it('skips run when queue is busy and retries after retryMs', async () => {
    busy = true
    const m = make([task('a')])
    m.start()
    await vi.advanceTimersByTimeAsync(10 * 60_000)
    expect(calls).toEqual([])
    busy = false
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(calls).toEqual(['a'])
    expect(await make([task('x')]).runOnce()).toBe(true)
    busy = true
    expect(await make([task('y')]).runOnce()).toBe(false)
    await m.dispose()
  })

  it('logs a failing task without blocking remaining tasks', async () => {
    const m = make([
      task('a', async () => {
        throw new Error('boom')
      }),
      task('b', async () => 3)
    ])
    expect(await m.runOnce()).toBe(true)
    expect(calls).toEqual(['a', 'b'])
    expect(log.warn).toHaveBeenCalledWith('maintenance: a failed', expect.any(Error))
    expect(log.info).toHaveBeenCalledWith('maintenance: b done (3 removed)')
  })

  it('cancels the next scheduled run and awaits the in-flight run on dispose', async () => {
    let release!: () => void
    const m = make([task('slow', () => new Promise<void>((r) => (release = r))), task('after')])
    const run = m.runOnce()
    let disposed = false
    const d = m.dispose().then(() => (disposed = true))
    await vi.advanceTimersByTimeAsync(0)
    expect(disposed).toBe(false)
    release()
    await d
    await run
    // Disposed mid-run: subsequent tasks and future runs are skipped.
    expect(calls).toEqual(['slow'])
    expect(await m.runOnce()).toBe(false)
    m.start()
    await vi.advanceTimersByTimeAsync(48 * HOUR)
    expect(calls).toEqual(['slow'])
  })
})
