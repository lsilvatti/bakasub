import { describe, expect, it } from 'vitest'
import { displayStatus } from './job-status'

describe('displayStatus', () => {
  it('a running job waiting for its turn to extract shows as queued', () => {
    expect(displayStatus({ status: 'running', progress: { step: 'extract', queued: true } })).toBe(
      'queued'
    )
  })

  it('any other job keeps its status', () => {
    expect(displayStatus({ status: 'running', progress: { step: 'extract' } })).toBe('running')
    expect(displayStatus({ status: 'completed', progress: { step: null, queued: true } })).toBe(
      'completed'
    )
  })
})
