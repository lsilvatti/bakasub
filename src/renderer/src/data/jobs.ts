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
  IpcInvokeContract,
  Job,
  JobCreateRequest,
  JobMemoryMode,
  JobProgressEvent,
  StartPreview
} from '@shared/ipc-contract'
import { IpcCallError, unwrap } from '@renderer/lib/ipc'
import { qk } from './query-keys'

/**
 * The jobs list. `jobs:progress` patches it on every chunk, so a component that needs only part
 * of it passes a `select`: TanStack Query shares the selected value structurally and re-renders
 * the component only when that value changes. Pass a stable function (module-level or
 * `useCallback`), otherwise it runs again on every render.
 */
export function useJobs(): UseQueryResult<Job[]>
export function useJobs<T>(select: (jobs: Job[]) => T): UseQueryResult<T>
export function useJobs<T>(select?: (jobs: Job[]) => T): UseQueryResult<T | Job[]> {
  return useQuery({
    queryKey: qk.jobs.list(),
    queryFn: () => unwrap(window.api.jobs.list()),
    select
  })
}

/** Jobs waiting for the person: confirmation, failed or interrupted (the "Needs you" tab). */
export const selectAttentionCount = (jobs: readonly Job[]): number =>
  jobs.filter((j) => matchesFilter(j, 'attention')).length

/** Some translation (not an extract or mux) finished. */
export const selectHasCompletedTranslation = (jobs: readonly Job[]): boolean =>
  jobs.some((j) => j.kind !== 'extract' && j.kind !== 'mux' && j.status.startsWith('completed'))

/** Counter of the sidebar and mobile header: does not re-render on progress chunks. */
export const useAttentionCount = (): number => useJobs(selectAttentionCount).data ?? 0

/** Live through `jobs:progress` (patched into this cache by `useJobEvents`). */
export const useJob = (id: string | null): UseQueryResult<Job> =>
  useQuery({
    queryKey: qk.jobs.detail(id ?? ''),
    queryFn: () => unwrap(window.api.jobs.get(id!)),
    enabled: id !== null,
    // A job that no longer exists will not come back: no retries, the screen shows it.
    retry: (count, err) =>
      !(err instanceof IpcCallError && err.code === 'JOB_NOT_FOUND') && count < 3
  })

/** Estimate, full coverage and system prompt summary recorded by the job's preflight. */
export const usePreflight = (
  id: string,
  enabled: boolean
): UseQueryResult<IpcInvokeContract['jobs:preflight']['res']> =>
  useQuery({
    queryKey: qk.jobs.preflight(id),
    queryFn: () => unwrap(window.api.jobs.preflight(id)),
    enabled
  })

/**
 * What this request would do if started now (`jobs:start-preview`). `needsReview: null` while
 * unknown: still checking, an embedded video track, or a failed check. Output choices do not change
 * the answer, so they stay out of the key.
 */
export function useStartPreview(request: JobCreateRequest | null): StartPreview {
  const keyed = request ? withoutOutput(request) : null
  const q = useQuery({
    queryKey: qk.jobs.startPreview(keyed),
    queryFn: () => unwrap(window.api.jobs.startPreview(request!)),
    enabled: request !== null,
    retry: false
  })
  return q.data ?? { needsReview: null }
}

function withoutOutput(request: JobCreateRequest): Partial<JobCreateRequest> {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { options, ...rest } = request as JobCreateRequest & { options?: unknown }
  return rest
}

export function useCreateJob(): UseMutationResult<Job, Error, JobCreateRequest> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (req) => unwrap(window.api.jobs.create(req)),
    onSuccess: (job) => {
      qc.setQueryData(qk.jobs.detail(job.id), job)
      qc.setQueryData<Job[]>(qk.jobs.list(), (list) => (list ? [job, ...list] : list))
    }
  })
}

export type JobAction = 'confirm' | 'cancel' | 'retry' | 'dismissConsistency'

const putJob = (qc: QueryClient, job: Job): void => {
  qc.setQueryData(qk.jobs.detail(job.id), job)
  qc.setQueryData<Job[]>(qk.jobs.list(), (list) => list?.map((j) => (j.id === job.id ? job : j)))
}

/**
 * Confirm / cancel / retry / dismiss the term suggestions: the Main answers with the updated job.
 * `memory` (retry only): omitted = the job's original choice.
 */
export function useJobAction(): UseMutationResult<
  Job,
  Error,
  { id: string; action: JobAction; memory?: JobMemoryMode }
> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, action, memory }) =>
      unwrap(
        action === 'retry' && memory
          ? window.api.jobs.retry(id, memory)
          : window.api.jobs[action](id)
      ),
    onSuccess: (job, { action }) => {
      putJob(qc, job)
      // Cancelling a retry of some lines brings back the estimate of the whole file.
      if (action === 'cancel') void qc.invalidateQueries({ queryKey: qk.jobs.preflight(job.id) })
    }
  })
}

/** The job goes back to the queue to be re-estimated: the old estimate is dropped. */
const putReestimated = (qc: QueryClient, job: Job): void => {
  putJob(qc, job)
  qc.removeQueries({ queryKey: qk.jobs.preflight(job.id) })
}

/**
 * Retry only the lines that stayed in the original language. The job goes back to the queue and
 * stops at the cost review for those lines; cancelling there brings the result back.
 */
export function useRetryLines(): UseMutationResult<Job, Error, { id: string; model?: string }> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, model }) => unwrap(window.api.jobs.retryLines(id, model)),
    onSuccess: (job) => putReestimated(qc, job)
  })
}

/**
 * A finished job translated again without the cache: a new job (same choices) that replaces the
 * old outputs in place. It lands in the list like `useCreateJob`.
 */
export function useRetranslate(): UseMutationResult<Job, Error, string> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id) => unwrap(window.api.jobs.retranslate(id)),
    onSuccess: (job) => {
      qc.setQueryData(qk.jobs.detail(job.id), job)
      qc.setQueryData<Job[]>(qk.jobs.list(), (list) => (list ? [job, ...list] : list))
    }
  })
}

/**
 * Cost review: use or ignore the cache. The job is re-estimated and stops again for confirmation.
 */
export function useSetJobMemory(): UseMutationResult<
  Job,
  Error,
  { id: string; memory: JobMemoryMode }
> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, memory }) => unwrap(window.api.jobs.setMemory(id, memory)),
    onSuccess: (job) => putReestimated(qc, job)
  })
}

/** The same choice for every file of a batch under review. */
export function useSetBatchMemory(): UseMutationResult<
  Job[],
  Error,
  { ids: readonly string[]; memory: JobMemoryMode }
> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ ids, memory }) =>
      Promise.all(ids.map((id) => unwrap(window.api.jobs.setMemory(id, memory)))),
    onSuccess: (jobs) => jobs.forEach((job) => putReestimated(qc, job)),
    // One file may fail after others changed: read those jobs again.
    onError: (_e, { ids }) => {
      void qc.invalidateQueries({ queryKey: qk.jobs.list() })
      for (const id of ids) invalidateJob(qc, id)
    }
  })
}

/** Cost review: translate with another model. Re-estimates like `useSetJobMemory`. */
export function useSetJobModel(): UseMutationResult<Job, Error, { id: string; model: string }> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ id, model }) => unwrap(window.api.jobs.setModel(id, model)),
    onSuccess: (job) => putReestimated(qc, job)
  })
}

/**
 * Patches a `jobs:progress` event into the cache (list + detail). Returns `false` when the job
 * is not cached (created elsewhere, e.g. by a batch): the caller refetches the list instead.
 */
export function applyJobProgress(qc: QueryClient, e: JobProgressEvent): boolean {
  const patch = (j: Job): Job => ({
    ...j,
    status: e.status,
    step: e.progress.step,
    progress: e.progress
  })
  let found = false
  qc.setQueryData<Job[]>(qk.jobs.list(), (list) =>
    list?.map((j) => {
      if (j.id !== e.id) return j
      found = true
      return patch(j)
    })
  )
  qc.setQueryData<Job>(qk.jobs.detail(e.id), (j) => (j ? patch(j) : j))
  return found
}

/** The job's own entries only: other jobs' detail and preflight stay as they are. */
function invalidateJob(qc: QueryClient, id: string): void {
  void qc.invalidateQueries({ queryKey: qk.jobs.detail(id), exact: true })
  void qc.invalidateQueries({ queryKey: qk.jobs.preflight(id), exact: true })
}

const COMPLETED: ReadonlySet<Job['status']> = new Set(['completed', 'completed-with-warnings'])

/**
 * Subscribes once (app root) to `jobs:progress`. Terminal states also refetch the job, since the
 * event does not carry `result`/`error`. Only the list and that job's entries are refetched.
 */
export function useJobEvents(qc: QueryClient): void {
  useEffect(
    () =>
      window.api.events.on('jobs:progress', (e) => {
        const before = qc.getQueryData<Job[]>(qk.jobs.list())?.find((j) => j.id === e.id)
        const known = applyJobProgress(qc, e)
        const terminal = !['queued', 'running', 'awaiting-confirmation'].includes(e.status)
        // Awaiting confirmation: `result.preflight` (the estimate) is new and not in the event.
        const estimated = e.status === 'awaiting-confirmation' && before?.status !== e.status
        if (!known) void qc.invalidateQueries({ queryKey: qk.jobs.list() })
        else if (terminal || estimated) {
          void qc.invalidateQueries({ queryKey: qk.jobs.list(), exact: true })
          invalidateJob(qc, e.id)
          if (terminal) void qc.invalidateQueries({ queryKey: qk.jobs.historyAll })
        }
        // A finished translation fills the Job Memory: a start preview may now hit the cache.
        // Marked stale only, read again the next time a screen asks for it.
        if (COMPLETED.has(e.status) && before?.status !== e.status)
          void qc.invalidateQueries({ queryKey: qk.jobs.startPreviewAll, refetchType: 'none' })
      }),
    [qc]
  )
}

export function jobCounts(jobs: readonly Job[] | undefined): {
  running: number
  queued: number
  awaiting: number
} {
  const c = { running: 0, queued: 0, awaiting: 0 }
  for (const j of jobs ?? []) {
    const status = j.status
    if (status === 'running') c.running++
    else if (status === 'queued') c.queued++
    else if (status === 'awaiting-confirmation') c.awaiting++
  }
  return c
}

/** Terminal jobs only (the Main refuses the rest with `JOB_INVALID_STATE`). */
/** Shows the job's saved files in the file manager; `missing` lists the ones gone from disk. */
export function useRevealJob(): UseMutationResult<
  { revealed: string[]; missing: string[] },
  Error,
  string
> {
  return useMutation({ mutationFn: (id) => unwrap(window.api.jobs.reveal(id)) })
}

export function useRemoveJob(): UseMutationResult<{ removed: true }, Error, string> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (id) => unwrap(window.api.jobs.remove(id)),
    onSuccess: (_r, id) => {
      qc.setQueryData<Job[]>(qk.jobs.list(), (list) => list?.filter((j) => j.id !== id))
      qc.removeQueries({ queryKey: qk.jobs.detail(id) })
      // The job stays in History, now archived.
      void qc.invalidateQueries({ queryKey: qk.jobs.historyAll })
    }
  })
}

/** Completed + cancelled, in one call (the Main deletes them in a single statement). */
export function useClearCompletedJobs(): UseMutationResult<{ removed: string[] }, Error, void> {
  const qc = useQueryClient()
  return useMutation({
    mutationFn: () => unwrap(window.api.jobs.clearCompleted()),
    onSuccess: ({ removed }) => {
      const gone = new Set(removed)
      qc.setQueryData<Job[]>(qk.jobs.list(), (list) => list?.filter((j) => !gone.has(j.id)))
      for (const id of removed) qc.removeQueries({ queryKey: qk.jobs.detail(id) })
      void qc.invalidateQueries({ queryKey: qk.jobs.historyAll })
    }
  })
}

export const ACTIVE_STATUSES: ReadonlySet<Job['status']> = new Set(['queued', 'running'])
export const RETRYABLE_STATUSES: ReadonlySet<Job['status']> = new Set([
  'failed',
  'cancelled',
  'interrupted'
])
export const isTerminal = (s: Job['status']): boolean =>
  !ACTIVE_STATUSES.has(s) && s !== 'awaiting-confirmation'

/** What "Remove finished" removes: the Main deletes completed and cancelled jobs. */
export const CLEARABLE_STATUSES: ReadonlySet<Job['status']> = new Set([
  'completed',
  'completed-with-warnings',
  'cancelled'
])

/**
 * A retry of a job cancelled at the cost review redoes the preflight and stops at the review
 * again, where the memory option is offered: offering it beside "Retry" too would be a no-op.
 */
export const retryReturnsToReview = (j: Pick<Job, 'status' | 'step'>): boolean =>
  j.status === 'cancelled' && j.step === 'preflight'

export type QueueFilter = 'all' | 'active' | 'attention' | 'done'

/**
 * Queue tabs. "Needs you": waiting for confirmation, failed or interrupted. "Done" holds only
 * what finished its work: a cancelled job appears under "All" (and is still cleared).
 */
export function matchesFilter(j: Job, f: QueueFilter): boolean {
  switch (f) {
    case 'all':
      return true
    case 'active':
      return ACTIVE_STATUSES.has(j.status)
    case 'attention':
      return (
        j.status === 'awaiting-confirmation' || j.status === 'failed' || j.status === 'interrupted'
      )
    case 'done':
      return j.status === 'completed' || j.status === 'completed-with-warnings'
  }
}

/** Renderer start: "this session" = jobs created since BakaSub opened. */
const SESSION_START = Date.now()

/** Spent in this session: final cost of finished jobs, cost so far of running ones. */
export function sessionCost(jobs: readonly Job[] | undefined, since = SESSION_START): number {
  return (jobs ?? [])
    .filter((j) => Date.parse(j.createdAt) >= since)
    .reduce((sum, j) => sum + (j.result?.usage?.cost ?? j.progress.cost ?? 0), 0)
}

/** Latest lane cooldown among running jobs (a 429 pauses every job on that lane). */
export function cooldownUntil(jobs: readonly Job[] | undefined): number | undefined {
  const until = (jobs ?? [])
    .map((j) => (j.progress.waiting?.reason === 'cooldown' ? j.progress.waiting.untilMs : 0))
    .reduce((a, b) => Math.max(a, b), 0)
  return until > Date.now() ? until : undefined
}
