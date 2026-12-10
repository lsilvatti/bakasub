import type { Job } from '@shared/ipc-contract'
import type { HistoryStatusFilter } from '@renderer/data/job-history'
import { matchesFilter } from '@renderer/data/jobs'

/** The same table serves the live queue and the read-only history. */
export type QueueMode = 'queue' | 'history'

/** Columns of the table: key of `queue.columns.*` and its class. Only the last one differs. */
export const columnsFor = (
  mode: QueueMode
): readonly (readonly [
  key: 'episode' | 'status' | 'lines' | 'cost' | 'time' | 'when',
  className: string
])[] => [
  ['episode', ''],
  ['status', 'w-32 @lg:w-44'],
  ['lines', 'hidden w-28 text-right @2xl:table-cell'],
  ['cost', 'hidden w-28 text-right @md:table-cell'],
  mode === 'history'
    ? ['when', 'hidden w-32 text-right @2xl:table-cell']
    : ['time', 'hidden w-24 text-right @2xl:table-cell']
]

/** The History view's filters, kept by the page so they survive flipping to the Queue and back. */
export interface HistoryFilterState {
  status: HistoryStatusFilter
  /** What the person typed; the request waits until typing pauses. */
  text: string
}

export const INITIAL_HISTORY_FILTERS: HistoryFilterState = { status: 'all', text: '' }

/** What the table shows for a value the app does not know yet: never a zero. */
export const UNKNOWN = '—'

/** Cost so far or final; `undefined` while nothing was billed or reported. */
export const costOf = (j: Job): number | undefined => j.result?.usage?.cost ?? j.progress.cost

/**
 * Lines of the job: `done` of `total` while translating, else the translatable total from the
 * estimate. `total` is `undefined` until it is known, and `done` only while the job reports it.
 */
export function linesOf(j: Job): { done?: number; total?: number } {
  const tr = j.progress.translation
  if (tr && tr.total > 0)
    return { done: j.status === 'running' ? tr.done : undefined, total: tr.total }
  const total = j.result?.preflight?.lines.total
  return total !== undefined ? { total } : {}
}

/** Share of the job done (0..1) while running; `undefined` = indeterminate. */
export function fractionOf(j: Job): number | undefined {
  const tr = j.progress.translation
  return tr && tr.total > 0 ? tr.done / tr.total : j.progress.stepFraction
}

/**
 * Work time: since the start while running, start to end once finished. `null` when the job
 * never started, is still waiting for its turn to extract, or has no end to measure to (so the
 * cell shows "—").
 */
export function elapsedMs(j: Job, now: number): number | null {
  if (!j.startedAt || j.status === 'queued') return null
  const start = Date.parse(j.startedAt)
  if (j.status === 'running') return Math.max(0, now - start)
  if (!j.finishedAt) return null
  return Math.max(0, Date.parse(j.finishedAt) - start)
}

/** `m:ss`, or `h:mm:ss` from one hour on (same shape as the subtitle timecodes). */
export function formatElapsed(ms: number): string {
  const s = Math.floor(ms / 1000)
  const pad = (n: number): string => String(n).padStart(2, '0')
  const h = Math.floor(s / 3600)
  return h > 0
    ? `${h}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`
    : `${Math.floor(s / 60)}:${pad(s % 60)}`
}

/** A row of the table: a job on its own, or a batch with the files the filter keeps. */
export type QueueEntry = { kind: 'job'; job: Job } | { kind: 'batch'; id: string; jobs: Job[] }

/** Jobs of one batch collapse into one entry, where the batch's first job would be. */
export function queueEntries(list: readonly Job[]): QueueEntry[] {
  const out: QueueEntry[] = []
  const batches = new Map<string, Job[]>()
  for (const job of list) {
    if (!job.batchId) {
      out.push({ kind: 'job', job })
      continue
    }
    const group = batches.get(job.batchId)
    if (group) group.push(job)
    else {
      const jobs = [job]
      batches.set(job.batchId, jobs)
      out.push({ kind: 'batch', id: job.batchId, jobs })
    }
  }
  return out
}

/**
 * Wall time of a batch: from its first start to its last end, or to `now` while a file runs.
 * A file waiting for the go-ahead counts up to when it stopped. `null` before any file started.
 */
export function batchElapsedMs(jobs: readonly Job[], now: number): number | null {
  const started = jobs.flatMap((j) => (j.startedAt ? [j] : []))
  if (!started.length) return null
  const start = Math.min(...started.map((j) => Date.parse(j.startedAt!)))
  const end = started.some((j) => j.status === 'running')
    ? now
    : Math.max(...started.map((j) => Date.parse(j.finishedAt ?? j.updatedAt)))
  return Math.max(0, end - start)
}

/** How a batch is open: closed, only the files that need the user, or every file. */
export type BatchView = 'closed' | 'attention' | 'all'

/**
 * What a batch row shows below it. Untouched, a batch with files that need the user opens on
 * those only; the user's choice (`chosen`) wins after that. The selected file is always in view.
 */
export function batchView(
  jobs: readonly Job[],
  chosen: 'closed' | 'all' | undefined,
  selected: string | undefined
): { view: BatchView; shown: Job[]; hidden: number } {
  const attention = jobs.filter((j) => matchesFilter(j, 'attention'))
  let view: BatchView = chosen ?? (attention.length ? 'attention' : 'closed')
  const pick = (v: BatchView): Job[] =>
    v === 'all' ? [...jobs] : v === 'attention' ? attention : []
  if (selected && jobs.some((j) => j.id === selected) && !pick(view).some((j) => j.id === selected))
    view = 'all'
  const shown = pick(view)
  return { view, shown, hidden: view === 'attention' ? jobs.length - shown.length : 0 }
}
