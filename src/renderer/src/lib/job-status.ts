import type { Job, JobStatus } from '@shared/ipc-contract'

/**
 * Status shown for a job: one that is running but waiting for its turn to extract (only one
 * extraction runs at a time) shows as queued.
 */
export const displayStatus = (j: Pick<Job, 'status' | 'progress'>): JobStatus =>
  j.status === 'running' && j.progress.queued ? 'queued' : j.status
