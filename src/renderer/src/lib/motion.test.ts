// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { motionAllowed, stepDirection, withViewTransition } from './motion'

describe('motion', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    Reflect.deleteProperty(document, 'startViewTransition')
  })

  it('runs the update at once where View Transitions do not exist (jsdom)', () => {
    const update = vi.fn()
    withViewTransition(update, ['step-forward'])
    expect(update).toHaveBeenCalledOnce()
  })

  it('skips the transition when the system asks to reduce motion', () => {
    vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce') }))
    const start = vi.fn()
    Object.assign(document, { startViewTransition: start })
    const update = vi.fn()
    withViewTransition(update)
    expect(start).not.toHaveBeenCalled()
    expect(update).toHaveBeenCalledOnce()
  })

  it('is off without Element.animate, so tests take the instant path', () => {
    expect(motionAllowed()).toBe(false)
  })

  it('names the direction of a step change', () => {
    expect(stepDirection(1, 2)).toBe('step-forward')
    expect(stepDirection(2, 0)).toBe('step-back')
    expect(stepDirection(1, 1)).toBe('step-forward')
  })
})
