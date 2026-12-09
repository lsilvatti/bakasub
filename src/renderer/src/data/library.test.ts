// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { cleanup, renderHook } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { installFakeApi, type FakeApi } from '@renderer/test/fake-api'
import {
  COVERAGE_INVALIDATE_THROTTLE_MS,
  shouldInvalidateLibraryQuery,
  useLibraryEvents
} from './library'
import { qk } from './query-keys'

const none = { ids: new Set<number>(), all: false }

describe('shouldInvalidateLibraryQuery', () => {
  it('always matches list queries of the same service', () => {
    expect(shouldInvalidateLibraryQuery(qk.library.sonarrSeries('pt-BR'), 'sonarr', none)).toBe(
      true
    )
    expect(shouldInvalidateLibraryQuery(qk.library.radarrMovies(), 'radarr', none)).toBe(true)
  })

  it('never matches the other service', () => {
    const all = { ids: new Set<number>(), all: true }
    expect(shouldInvalidateLibraryQuery(qk.library.radarrMovies(), 'sonarr', all)).toBe(false)
    expect(shouldInvalidateLibraryQuery(qk.library.sonarrSeriesDetail(1), 'radarr', all)).toBe(
      false
    )
  })

  it('matches a detail query only when its id was touched or on a global invalidation', () => {
    const touched = { ids: new Set([7]), all: false }
    expect(shouldInvalidateLibraryQuery(qk.library.sonarrSeriesDetail(7), 'sonarr', touched)).toBe(
      true
    )
    expect(shouldInvalidateLibraryQuery(qk.library.sonarrSeriesDetail(8), 'sonarr', touched)).toBe(
      false
    )
    expect(shouldInvalidateLibraryQuery(qk.library.radarrMovieDetail(8), 'radarr', touched)).toBe(
      false
    )
    expect(
      shouldInvalidateLibraryQuery(qk.library.radarrMovieDetail(8), 'radarr', {
        ids: new Set(),
        all: true
      })
    ).toBe(true)
  })
})

describe('useLibraryEvents', () => {
  let fake: FakeApi
  let qc: QueryClient

  const invalidated = (key: readonly unknown[]): boolean =>
    qc.getQueryState(key)?.isInvalidated ?? false

  const seed = (): void => {
    qc.setQueryData(qk.library.sonarrSeries(), { items: [] })
    qc.setQueryData(qk.library.sonarrSeriesDetail(1), {})
    qc.setQueryData(qk.library.sonarrSeriesDetail(2), {})
    qc.setQueryData(qk.library.radarrMovies(), { items: [] })
    qc.setQueryData(qk.library.radarrMovieDetail(1), {})
  }

  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(10_000)
    fake = installFakeApi()
    qc = new QueryClient()
    seed()
    renderHook(() => useLibraryEvents(qc))
  })

  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('warmup ids for other items leave the open detail untouched', () => {
    fake.emit('library:coverage-updated', { service: 'sonarr', ids: [2, 3] })

    expect(invalidated(qk.library.sonarrSeries())).toBe(true)
    expect(invalidated(qk.library.sonarrSeriesDetail(2))).toBe(true)
    expect(invalidated(qk.library.sonarrSeriesDetail(1))).toBe(false)
    expect(invalidated(qk.library.radarrMovies())).toBe(false)
  })

  it('throttles list invalidation to one trailing flush per window, merging ids', () => {
    const spy = vi.spyOn(qc, 'invalidateQueries')
    fake.emit('library:coverage-updated', { service: 'sonarr', ids: [3] })
    expect(spy).toHaveBeenCalledTimes(1)
    seed()

    for (let i = 0; i < 8; i++) {
      vi.advanceTimersByTime(100)
      fake.emit('library:coverage-updated', { service: 'sonarr', ids: [i === 4 ? 1 : 10 + i] })
    }
    expect(spy).toHaveBeenCalledTimes(1)
    expect(invalidated(qk.library.sonarrSeries())).toBe(false)

    vi.advanceTimersByTime(COVERAGE_INVALIDATE_THROTTLE_MS)
    expect(spy).toHaveBeenCalledTimes(2)
    expect(invalidated(qk.library.sonarrSeries())).toBe(true)
    expect(invalidated(qk.library.sonarrSeriesDetail(1))).toBe(true)
    expect(invalidated(qk.library.sonarrSeriesDetail(2))).toBe(false)
  })

  it('keeps the throttle window at least 750 ms', () => {
    expect(COVERAGE_INVALIDATE_THROTTLE_MS).toBeGreaterThanOrEqual(750)
  })

  it('a global invalidation flushes immediately and refetches every detail', () => {
    fake.emit('library:coverage-updated', { service: 'radarr', ids: [5] })
    seed()
    vi.advanceTimersByTime(10)

    fake.emit('library:coverage-updated', { service: 'radarr', ids: [], invalidated: true })
    expect(invalidated(qk.library.radarrMovies())).toBe(true)
    expect(invalidated(qk.library.radarrMovieDetail(1))).toBe(true)
    expect(invalidated(qk.library.sonarrSeriesDetail(1))).toBe(false)
  })

  it('a targeted invalidation flushes immediately but only for that item', () => {
    fake.emit('library:coverage-updated', { service: 'sonarr', ids: [9] })
    seed()
    vi.advanceTimersByTime(10)

    fake.emit('library:coverage-updated', { service: 'sonarr', ids: [2], invalidated: true })
    expect(invalidated(qk.library.sonarrSeriesDetail(2))).toBe(true)
    expect(invalidated(qk.library.sonarrSeriesDetail(1))).toBe(false)
  })
})
