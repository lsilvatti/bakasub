import { describe, expect, it } from 'vitest'
import { etaText, remainingMs } from './eta'

const start = '2026-12-01T10:00:00.000Z'
const at = (ms: number): number => Date.parse(start) + ms

describe('remainingMs', () => {
  it('projects the pace of the lines the AI translated, ignoring the cache', () => {
    // 200 translated in 100 s (the 800 from the cache do not count): 400 left take 200 s.
    expect(remainingMs({ done: 1000, total: 1400, cached: 800 }, start, at(100_000))).toBe(200_000)
  })

  it('waits for a few lines and a few seconds', () => {
    expect(remainingMs({ done: 3, total: 100, cached: 0 }, start, at(60_000))).toBeNull()
    expect(remainingMs({ done: 50, total: 100, cached: 0 }, start, at(2_000))).toBeNull()
    expect(remainingMs({ done: 50, total: 100, cached: 0 }, null, at(60_000))).toBeNull()
  })

  it('has nothing to estimate when everything is done', () => {
    expect(remainingMs({ done: 100, total: 100, cached: 0 }, start, at(60_000))).toBeNull()
  })
})

describe('etaText', () => {
  it('rounds to the minute, then to hours', () => {
    expect(etaText(20_000)).toEqual({ key: 'jobs.eta.lessThanMinute' })
    expect(etaText(40_000)).toEqual({ key: 'jobs.eta.minutes', count: 1 })
    expect(etaText(14 * 60_000)).toEqual({ key: 'jobs.eta.minutes', count: 14 })
    expect(etaText(80 * 60_000)).toEqual({ key: 'jobs.eta.hours', hours: 1, minutes: 20 })
    expect(etaText(120 * 60_000)).toEqual({ key: 'jobs.eta.hoursOnly', hours: 2 })
  })
})
