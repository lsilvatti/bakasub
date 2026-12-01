import { describe, expect, it } from 'vitest'
import type { JobSpec } from '../jobs/job-spec'
import { preflightDecision } from './decision'

const spec = (over: object = {}): JobSpec =>
  ({ kind: 'translate', confirmBeforeTranslate: true, ...over }) as JobSpec
const cost = (high: number): { cost: { low: number; high: number } } => ({
  cost: { low: high, high }
})
const decide = (
  over: Partial<Parameters<typeof preflightDecision>[0]> = {}
): ReturnType<typeof preflightDecision> =>
  preflightDecision({
    spec: spec(),
    estimate: { ...cost(0.2), freeQuota: undefined },
    threshold: 0,
    ...over
  } as Parameters<typeof preflightDecision>[0])

describe('preflightDecision', () => {
  it('stops for a paid translation at the default limit', () => {
    expect(decide()).toBe('needs-confirmation')
  })

  it('goes on alone when nothing costs (everything in the cache)', () => {
    expect(decide({ estimate: cost(0) as never })).toBe('auto-confirmed')
  })

  it('goes on alone below the auto-confirm limit', () => {
    expect(decide({ threshold: 0.5 })).toBe('auto-confirmed')
  })

  it('stops when the free quota is short, even at zero cost', () => {
    expect(decide({ estimate: { ...cost(0), freeQuota: { enough: false } } as never })).toBe(
      'needs-confirmation'
    )
  })

  it('leaves the limit to the batch', () => {
    expect(decide({ spec: spec({ deferConfirmToBatch: true }), estimate: cost(0) as never })).toBe(
      'needs-confirmation'
    )
  })

  it('stops again when the review re-estimates, and keeps an accepted estimate', () => {
    expect(decide({ estimate: cost(0) as never, reviewing: true })).toBe('needs-confirmation')
    expect(decide({ preconfirmed: true })).toBe('confirmed')
  })

  it('never asks without confirmBeforeTranslate, except for a line retry', () => {
    const quiet = spec({ confirmBeforeTranslate: false })
    expect(decide({ spec: quiet })).toBe('auto-confirmed')
    expect(decide({ spec: quiet, retry: true })).toBe('needs-confirmation')
  })
})
