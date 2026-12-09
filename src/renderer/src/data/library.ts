import { useEffect } from 'react'
import {
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  type UseMutationResult,
  type UseQueryResult
} from '@tanstack/react-query'
import type {
  RadarrLibraryListResponse,
  RadarrMovieDetail,
  SonarrLibraryListResponse,
  SonarrSeriesDetail
} from '@shared/ipc-contract'
import { unwrap } from '@renderer/lib/ipc'
import { qk } from './query-keys'

export const COVERAGE_INVALIDATE_THROTTLE_MS = 1000

export function useSonarrSeries(opts: {
  targetLang?: string
  enabled: boolean
}): UseQueryResult<SonarrLibraryListResponse> {
  return useQuery({
    queryKey: qk.library.sonarrSeries(opts.targetLang),
    queryFn: () =>
      unwrap(
        window.api.library.sonarrSeries(
          opts.targetLang ? { targetLang: opts.targetLang } : undefined
        )
      ),
    enabled: opts.enabled,
    retry: false
  })
}

export function useRefreshSonarrSeries(): UseMutationResult<
  SonarrLibraryListResponse,
  Error,
  { targetLang?: string }
> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ targetLang }) =>
      unwrap(
        window.api.library.sonarrSeries({
          ...(targetLang ? { targetLang } : {}),
          refresh: true
        })
      ),
    onSuccess: (data, { targetLang }) => {
      const targetKey = targetLang ?? '__default__'
      qc.setQueryData(qk.library.sonarrSeries(targetLang), data)
      void qc.invalidateQueries({
        queryKey: qk.library.sonarr(),
        predicate: (q) => q.queryKey[2] !== 'series' || q.queryKey[3] !== targetKey
      })
    },
    onError: (_err, { targetLang }) => {
      void qc.invalidateQueries({ queryKey: qk.library.sonarrSeries(targetLang) })
    }
  })
}

export function useSonarrSeriesDetail(opts: {
  seriesId: number
  targetLang?: string
  enabled: boolean
}): UseQueryResult<SonarrSeriesDetail> {
  const validId = Number.isInteger(opts.seriesId) && opts.seriesId > 0
  return useQuery({
    queryKey: qk.library.sonarrSeriesDetail(opts.seriesId, opts.targetLang),
    queryFn: () =>
      unwrap(
        window.api.library.sonarrSeriesDetail({
          seriesId: opts.seriesId,
          ...(opts.targetLang ? { targetLang: opts.targetLang } : {})
        })
      ),
    enabled: opts.enabled && validId,
    retry: false
  })
}

export function useRefreshSonarrSeriesDetail(): UseMutationResult<
  SonarrSeriesDetail,
  Error,
  { seriesId: number; targetLang?: string }
> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ seriesId, targetLang }) =>
      unwrap(
        window.api.library.sonarrSeriesDetail({
          seriesId,
          ...(targetLang ? { targetLang } : {}),
          refresh: true
        })
      ),
    onSuccess: (data, { seriesId, targetLang }) => {
      qc.setQueryData(qk.library.sonarrSeriesDetail(seriesId, targetLang), data)
      void qc.invalidateQueries({ queryKey: qk.library.sonarr() })
    },
    onError: (_err, { seriesId, targetLang }) => {
      void qc.invalidateQueries({ queryKey: qk.library.sonarrSeriesDetail(seriesId, targetLang) })
    }
  })
}

export function useRadarrMovies(opts: {
  targetLang?: string
  enabled: boolean
}): UseQueryResult<RadarrLibraryListResponse> {
  return useQuery({
    queryKey: qk.library.radarrMovies(opts.targetLang),
    queryFn: () =>
      unwrap(
        window.api.library.radarrMovies(
          opts.targetLang ? { targetLang: opts.targetLang } : undefined
        )
      ),
    enabled: opts.enabled,
    retry: false
  })
}

export function useRefreshRadarrMovies(): UseMutationResult<
  RadarrLibraryListResponse,
  Error,
  { targetLang?: string }
> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ targetLang }) =>
      unwrap(
        window.api.library.radarrMovies({
          ...(targetLang ? { targetLang } : {}),
          refresh: true
        })
      ),
    onSuccess: (data, { targetLang }) => {
      const targetKey = targetLang ?? '__default__'
      qc.setQueryData(qk.library.radarrMovies(targetLang), data)
      void qc.invalidateQueries({
        queryKey: qk.library.radarr(),
        predicate: (q) => q.queryKey[2] !== 'movies' || q.queryKey[3] !== targetKey
      })
    },
    onError: (_err, { targetLang }) => {
      void qc.invalidateQueries({ queryKey: qk.library.radarrMovies(targetLang) })
    }
  })
}

export function useRadarrMovieDetail(opts: {
  movieId: number
  targetLang?: string
  enabled: boolean
}): UseQueryResult<RadarrMovieDetail> {
  const validId = Number.isInteger(opts.movieId) && opts.movieId > 0
  return useQuery({
    queryKey: qk.library.radarrMovieDetail(opts.movieId, opts.targetLang),
    queryFn: () =>
      unwrap(
        window.api.library.radarrMovieDetail({
          movieId: opts.movieId,
          ...(opts.targetLang ? { targetLang: opts.targetLang } : {})
        })
      ),
    enabled: opts.enabled && validId,
    retry: false
  })
}

export function useRefreshRadarrMovieDetail(): UseMutationResult<
  RadarrMovieDetail,
  Error,
  { movieId: number; targetLang?: string }
> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ movieId, targetLang }) =>
      unwrap(
        window.api.library.radarrMovieDetail({
          movieId,
          ...(targetLang ? { targetLang: targetLang } : {}),
          refresh: true
        })
      ),
    onSuccess: (data, { movieId, targetLang }) => {
      qc.setQueryData(qk.library.radarrMovieDetail(movieId, targetLang), data)
      void qc.invalidateQueries({ queryKey: qk.library.radarr() })
    },
    onError: (_err, { movieId, targetLang }) => {
      void qc.invalidateQueries({ queryKey: qk.library.radarrMovieDetail(movieId, targetLang) })
    }
  })
}

type LibraryService = 'sonarr' | 'radarr'

/** Coverage changes collected between two flushes of one service. */
interface PendingCoverage {
  ids: Set<number>
  /** A global invalidation (`invalidated` with no ids): every query of the service refetches. */
  all: boolean
}

const DETAIL_KIND: Record<LibraryService, string> = {
  sonarr: 'series-detail',
  radarr: 'movie-detail'
}

/**
 * Whether a `['library', service, ...]` query must refetch for `pending`. List queries always do
 * (any item's coverage cell may have changed); a detail query only when its own id was touched or
 * on a global invalidation, so warmup of other items never refetches the open detail screen.
 */
export function shouldInvalidateLibraryQuery(
  queryKey: readonly unknown[],
  service: LibraryService,
  pending: { ids: ReadonlySet<number>; all: boolean }
): boolean {
  if (queryKey[0] !== 'library' || queryKey[1] !== service) return false
  if (pending.all || queryKey[2] !== DETAIL_KIND[service]) return true
  return typeof queryKey[3] === 'number' && pending.ids.has(queryKey[3])
}

/**
 * Subscribes once (app root) to `library:coverage-updated` and invalidates Sonarr/Radarr library
 * queries with leading+trailing throttling, so background warmup refreshes list cells at most once
 * per `COVERAGE_INVALIDATE_THROTTLE_MS` instead of on every 25 ms main-process batch. Ids are
 * accumulated across the window and only matching detail queries are invalidated.
 */
export function useLibraryEvents(qc: QueryClient, enabled = true): void {
  useEffect(() => {
    if (!enabled) return
    const timers: Record<LibraryService, ReturnType<typeof setTimeout> | null> = {
      sonarr: null,
      radarr: null
    }
    const lastFlush: Record<LibraryService, number> = { sonarr: 0, radarr: 0 }
    const pending: Record<LibraryService, PendingCoverage> = {
      sonarr: { ids: new Set(), all: false },
      radarr: { ids: new Set(), all: false }
    }

    const flush = (service: LibraryService): void => {
      if (timers[service] !== null) {
        clearTimeout(timers[service]!)
        timers[service] = null
      }
      lastFlush[service] = Date.now()
      const batch = pending[service]
      pending[service] = { ids: new Set(), all: false }
      void qc.invalidateQueries({
        queryKey: service === 'sonarr' ? qk.library.sonarr() : qk.library.radarr(),
        predicate: (q) => shouldInvalidateLibraryQuery(q.queryKey, service, batch)
      })
    }

    const unsub = window.api.events.on('library:coverage-updated', (e) => {
      const acc = pending[e.service]
      for (const id of e.ids) acc.ids.add(id)
      if (e.invalidated && e.ids.length === 0) acc.all = true

      const elapsed = Date.now() - lastFlush[e.service]
      if (e.invalidated || elapsed >= COVERAGE_INVALIDATE_THROTTLE_MS) {
        flush(e.service)
        return
      }
      if (timers[e.service] === null) {
        timers[e.service] = setTimeout(
          () => flush(e.service),
          COVERAGE_INVALIDATE_THROTTLE_MS - elapsed
        )
      }
    })

    return () => {
      unsub()
      if (timers.sonarr !== null) clearTimeout(timers.sonarr)
      if (timers.radarr !== null) clearTimeout(timers.radarr)
    }
  }, [qc, enabled])
}
