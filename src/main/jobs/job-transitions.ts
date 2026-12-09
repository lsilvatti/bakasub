import type { JobStatus } from '../../shared/ipc-contract'

/** Statuses after which a job emits no further transition until it is retried (back to `queued`). */
export const TERMINAL_JOB_STATUSES: ReadonlySet<JobStatus> = new Set([
  'completed',
  'completed-with-warnings',
  'failed',
  'cancelled',
  'interrupted'
])

/**
 * Status de-duplication for `jobs:progress` (which repeats the status on every progress tick).
 * Returns `true` when `status` is a transition for `id`. Terminal statuses drop the entry so the
 * map only holds jobs that are still alive.
 */
export function trackJobTransition(
  lastStatus: Map<string, JobStatus>,
  id: string,
  status: JobStatus
): boolean {
  if (lastStatus.get(id) === status) return false
  if (TERMINAL_JOB_STATUSES.has(status)) lastStatus.delete(id)
  else lastStatus.set(id, status)
  return true
}
