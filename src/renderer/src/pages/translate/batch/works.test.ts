import { describe, expect, it } from 'vitest'
import type { BatchRow } from './batch-rows'
import { episodeRuns } from './works'

const row = (season: number | null, episode: number | null, include = true): BatchRow =>
  ({ season, episode, include }) as BatchRow

describe('episodeRuns', () => {
  it('writes one episode as a code', () => {
    expect(episodeRuns([row(1, 5)])).toEqual(['S01E05'])
  })
  it('joins a contiguous run into a range, whatever the order', () => {
    expect(episodeRuns([row(1, 3), row(1, 1), row(1, 2)])).toEqual(['S01E01–S01E03'])
  })
  it('splits gaps and seasons into separate runs', () => {
    expect(episodeRuns([row(1, 1), row(1, 2), row(1, 4), row(2, 1)])).toEqual([
      'S01E01–S01E02',
      'S01E04',
      'S02E01'
    ])
  })
  it('ignores excluded rows, unknown episodes and repeats', () => {
    expect(episodeRuns([row(1, 1), row(1, 1), row(1, 2, false), row(null, null)])).toEqual([
      'S01E01'
    ])
  })
})
