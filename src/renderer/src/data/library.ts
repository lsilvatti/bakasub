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

const COVERAGE_INVALIDATE_THROTTLE_MS = 250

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

/**
 * Subscribes once (app root) to `library:coverage-updated` and invalidates Sonarr/Radarr library
 * queries with leading+trailing throttling so background scans refresh cells without flooding IPC.
 */
export function useLibraryEvents(qc: QueryClient, enabled = true): void {
  useEffect(() => {
    if (!enabled) return
    const timers: Record<'sonarr' | 'radarr', ReturnType<typeof setTimeout> | null> = {
      sonarr: null,
      radarr: null
    }
    const lastFlush: Record<'sonarr' | 'radarr', number> = { sonarr: 0, radarr: 0 }

    const flush = (service: 'sonarr' | 'radarr'): void => {
      if (timers[service] !== null) {
        clearTimeout(timers[service]!)
        timers[service] = null
      }
      lastFlush[service] = Date.now()
      const queryKey = service === 'sonarr' ? qk.library.sonarr() : qk.library.radarr()
      void qc.invalidateQueries({ queryKey })
    }

    const unsub = window.api.events.on('library:coverage-updated', (e) => {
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
