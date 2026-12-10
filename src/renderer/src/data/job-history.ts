import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
  type UseInfiniteQueryResult,
  type UseMutationResult
} from '@tanstack/react-query'
import type { Job, JobHistoryStatus } from '@shared/ipc-contract'
import { unwrap } from '@renderer/lib/ipc'
import { qk } from './query-keys'

/** Jobs per request; "Show more" asks for the next page. */
export const HISTORY_PAGE_SIZE = 50

/** Status filter of the History view: every finished job, or one outcome. */
export type HistoryStatusFilter =
  | 'all'
  | Extract<JobHistoryStatus, 'completed' | 'completed-with-warnings' | 'failed' | 'cancelled'>

export interface HistoryFilters {
  status: HistoryStatusFilter
  /** File or title text, already trimmed. Empty = no search. */
  query: string
}

export interface HistoryList {
  /** The pages loaded so far, newest first, without repeats. */
  jobs: Job[]
  /** Finished jobs that match the filters, loaded or not. */
  total: number
}

/**
 * Finished jobs, archived or still in the Queue, a page at a time (`jobs:history`). New jobs end
 * while the user pages, which shifts the offsets: a job seen twice is kept once.
 */
export function useJobHistory(filters: HistoryFilters): UseInfiniteQueryResult<HistoryList, Error> {
  return useInfiniteQuery({
    queryKey: qk.jobs.history(filters.status, filters.query),
    initialPageParam: 0,
    queryFn: ({ pageParam }) =>
      unwrap(
        window.api.jobs.history({
          limit: HISTORY_PAGE_SIZE,
          offset: pageParam,
          ...(filters.status === 'all' ? {} : { status: filters.status }),
          ...(filters.query ? { query: filters.query } : {})
        })
      ),
    getNextPageParam: (last, pages) =>
      last.hasMore ? pages.reduce((n, p) => n + p.items.length, 0) : undefined,
    select: (data): HistoryList => {
      const jobs = [...new Map(data.pages.flatMap((p) => p.items).map((j) => [j.id, j])).values()]
      return { jobs, total: data.pages.at(-1)?.total ?? 0 }
    },
    // A new filter keeps the previous rows on screen until its first page arrives.
    placeholderData: keepPreviousData
  })
}

/** After a permanent deletion: History, the Queue (a finished job may still be there) and the job. */
function forget(qc: ReturnType<typeof useQueryClient>, id: string): void {
  qc.setQueryData<Job[]>(qk.jobs.list(), (list) => list?.filter((j) => j.id !== id))
  qc.removeQueries({ queryKey: qk.jobs.detail(id) })
  qc.removeQueries({ queryKey: qk.jobs.preflight(id) })
}

/** Deletes one finished job for good (`jobs:purge`). It also leaves the statistics. */
export function useDeleteHistoryJob(): UseMutationResult<{ deleted: number }, Error, string> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id) => unwrap(window.api.jobs.purge({ id })),
    onSuccess: (_r, id) => {
      forget(qc, id)
      void qc.invalidateQueries({ queryKey: qk.jobs.historyAll })
    }
  })
}

/** Deletes for good the jobs removed from the Queue more than `days` days ago. */
export function usePurgeHistory(): UseMutationResult<{ deleted: number }, Error, number> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (days) => unwrap(window.api.jobs.purge({ olderThanDays: days })),
    onSuccess: () => void qc.invalidateQueries({ queryKey: qk.jobs.historyAll })
  })
}
