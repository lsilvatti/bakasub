import { useEffect } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import { qk } from '@renderer/data/query-keys'
import { streamStatus, type StreamStatusStore } from './stream-status'

/** What the event stream keeps fresh: refetched when it comes back after a drop. */
export const RESYNC_KEYS = [qk.jobs.all, qk.batches.all, qk.sidecars.all] as const

export function resyncQueries(queryClient: QueryClient): void {
  for (const queryKey of RESYNC_KEYS) void queryClient.invalidateQueries({ queryKey })
}

/** Web UI: the queue, batches and video tools are read again after the stream reconnects. */
export function useStreamResync(
  queryClient: QueryClient,
  store: StreamStatusStore = streamStatus
): void {
  useEffect(() => store.onResync(() => resyncQueries(queryClient)), [queryClient, store])
}
