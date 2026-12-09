import { updatePending, useAppUpdateStatus } from '@renderer/data/app'
import { useAttentionCount } from '@renderer/data/jobs'

/** Counts jobs needing the user and pending app updates for sidebar/header indicators. */
export function useNavAlerts(): { needsYou: number; updateReady: boolean } {
  // The queue counter is what needs the person (confirm, failed, interrupted), not what is busy.
  const needsYou = useAttentionCount()
  const updateReady = updatePending(useAppUpdateStatus().data)
  return { needsYou, updateReady }
}
