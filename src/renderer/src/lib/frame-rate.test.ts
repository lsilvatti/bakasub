import { describe, expect, it } from 'vitest'
import { frameRatesDiffer } from './frame-rate'

describe('frameRatesDiffer', () => {
  it.each([
    [23.976023976, 23.976],
    [23.976023976, 23.98],
    [25, 25],
    [25, 25.01],
    [29.97, 29.97002997]
  ])('%s and %s are the same rate', (a, b) => {
    expect(frameRatesDiffer(a, b)).toBe(false)
    expect(frameRatesDiffer(b, a)).toBe(false)
  })

  it.each([
    [23.976, 25],
    [23.976, 24],
    [29.97, 30],
    [25, 25.011]
  ])('%s and %s differ', (a, b) => {
    expect(frameRatesDiffer(a, b)).toBe(true)
    expect(frameRatesDiffer(b, a)).toBe(true)
  })

  it.each([undefined, 0, -25, Number.NaN, Number.POSITIVE_INFINITY])(
    'says nothing when a side is %s',
    (missing) => {
      expect(frameRatesDiffer(missing, 25)).toBe(false)
      expect(frameRatesDiffer(25, missing)).toBe(false)
    }
  )
})
