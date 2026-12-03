import { describe, expect, it } from 'vitest'
import type { Job } from '@shared/ipc-contract'
import { historyArtwork, pickArtwork } from './history-backdrop'

const job = (createdAt: string, backdropUrl?: string): Job =>
  ({ createdAt, media: backdropUrl ? { backdropUrl } : undefined }) as unknown as Job

describe('historyArtwork', () => {
  it('lists each title artwork once, oldest job first, skipping jobs without one', () => {
    const jobs = [
      job('2026-12-02T10:00:00Z', 'b.jpg'),
      job('2026-12-01T10:00:00Z', 'a.jpg'),
      job('2026-12-03T10:00:00Z'),
      job('2026-12-04T10:00:00Z', 'a.jpg')
    ]
    expect(historyArtwork(jobs)).toEqual(['a.jpg', 'b.jpg'])
  })

  it('is empty without jobs', () => {
    expect(historyArtwork(undefined)).toEqual([])
  })
})

describe('pickArtwork', () => {
  it('draws one artwork from the history', () => {
    expect(pickArtwork(['a', 'b', 'c'], 0.5, undefined)).toBe('b')
    expect(pickArtwork(['a', 'b', 'c'], 0.99, undefined)).toBe('c')
  })

  it('keeps the artwork on screen while it is still in the history', () => {
    expect(pickArtwork(['x', 'a', 'b'], 0, 'b')).toBe('b')
  })

  it('draws again when the artwork on screen left the history', () => {
    expect(pickArtwork(['a', 'c'], 0.6, 'b')).toBe('c')
  })

  it('shows nothing when the history has no artwork', () => {
    expect(pickArtwork([], 0.3, 'b')).toBeUndefined()
  })
})
