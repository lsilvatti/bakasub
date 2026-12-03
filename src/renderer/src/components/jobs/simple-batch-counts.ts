import type { Job } from '@shared/ipc-contract'
import { displayStatus } from '@renderer/lib/job-status'

export interface JobCounts {
  queued: number
  running: number
  done: number
  /** Failed or interrupted. */
  failed: number
  cancelled: number
}

export function jobCounts(jobs: readonly Job[]): JobCounts {
  const c: JobCounts = { queued: 0, running: 0, done: 0, failed: 0, cancelled: 0 }
  for (const j of jobs) {
    const status = displayStatus(j)
    if (status === 'queued' || status === 'awaiting-confirmation') c.queued++
    else if (status === 'running') c.running++
    else if (status === 'completed' || status === 'completed-with-warnings') c.done++
    else if (status === 'cancelled') c.cancelled++
    else c.failed++
  }
  return c
}
