import { updatePending, useAppUpdateStatus } from '@renderer/data/app'
import { matchesFilter, useJobs } from '@renderer/data/jobs'

/** Counts jobs needing the user and pending app updates for sidebar/header indicators. */
export function useNavAlerts(): { needsYou: number; updateReady: boolean } {
  // The queue counter is what needs the person (confirm, failed, interrupted), not what is busy.
  const needsYou = (useJobs().data ?? []).filter((j) => matchesFilter(j, 'attention')).length
  const updateReady = updatePending(useAppUpdateStatus().data)
  return { needsYou, updateReady }
}
