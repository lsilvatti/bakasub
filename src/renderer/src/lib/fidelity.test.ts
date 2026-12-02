import { describe, expect, it } from 'vitest'
import { nearestFidelity } from './fidelity'

describe('fidelity', () => {
  it('maps the three points exactly', () => {
    expect(nearestFidelity(0.2)).toBe('faithful')
    expect(nearestFidelity(0.4)).toBe('balanced')
    expect(nearestFidelity(0.8)).toBe('free')
  })

  it('any other saved value shows the nearest point', () => {
    expect(nearestFidelity(0)).toBe('faithful')
    expect(nearestFidelity(0.35)).toBe('balanced')
    expect(nearestFidelity(0.45)).toBe('balanced')
    expect(nearestFidelity(0.7)).toBe('free')
    expect(nearestFidelity(2)).toBe('free')
  })

  it('a tie goes to the more faithful point', () => {
    expect(nearestFidelity(0.3)).toBe('faithful')
    expect(nearestFidelity(0.6)).toBe('balanced')
  })
})
