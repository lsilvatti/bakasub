import type { Job } from '@shared/ipc-contract'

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
 * never started or has no end to measure to (so the cell shows "—").
 */
export function elapsedMs(j: Job, now: number): number | null {
  if (!j.startedAt) return null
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
