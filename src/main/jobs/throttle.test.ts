import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createThrottle } from './throttle'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

describe('createThrottle', () => {
  it('emits the first value immediately, then at most one per window with the latest value', () => {
    const out: number[] = []
    const t = createThrottle<number>(250, (v) => out.push(v))
    t.push(1)
    t.push(2)
    t.push(3)
    expect(out).toEqual([1])
    vi.advanceTimersByTime(250)
    expect(out).toEqual([1, 3])
    vi.advanceTimersByTime(1000)
    expect(out).toEqual([1, 3])
  })
  it('flush emits pending value immediately; cancel discards it', () => {
    const out: number[] = []
    const t = createThrottle<number>(250, (v) => out.push(v))
    t.push(1)
    t.push(2)
    t.flush()
    expect(out).toEqual([1, 2])
    t.push(3)
    t.push(4)
    t.cancel()
    vi.advanceTimersByTime(500)
    expect(out).toEqual([1, 2, 3])
  })
})
