import { useState } from 'react'
import type { Job } from '@shared/ipc-contract'
import { useJobs } from '@renderer/data/jobs'
import { useSetting } from '@renderer/data/preferences'

const NONE: readonly string[] = []

/** Drawn once per app launch: the history artwork changes only when BakaSub opens again. */
const SESSION_DRAW = Math.random()

/** Distinct artwork of the titles in the queue, oldest job first (stable order for the draw). */
export function historyArtwork(jobs: readonly Job[] | undefined): string[] {
  const sorted = [...(jobs ?? [])].sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  return [...new Set(sorted.flatMap((j) => (j.media?.backdropUrl ? [j.media.backdropUrl] : [])))]
}

/**
 * Keeps the artwork already on screen while it is still in the history (a new job does not
 * swap it); otherwise draws one with `draw` in [0, 1).
 */
export function pickArtwork(
  urls: readonly string[],
  draw: number,
  current: string | undefined
): string | undefined {
  if (current && urls.includes(current)) return current
  return urls.length ? urls[Math.floor(draw * urls.length) % urls.length] : undefined
}

/**
 * Artwork from the queue history for screens without their own (Settings → General → "Artwork
 * in the background", on by default). Nothing new is looked up: it reuses the jobs' TMDB artwork,
 * already in the local artwork cache.
 */
export function useHistoryBackdrop(): string | undefined {
  const [enabled] = useSetting('ui.historyBackdrop')
  // Selected: the URL list keeps its reference across progress chunks, so the shell does not
  // re-render on every `jobs:progress`.
  const urls = useJobs(historyArtwork).data ?? NONE
  const [shown, setShown] = useState<string | undefined>()
  const next = pickArtwork(urls, SESSION_DRAW, shown)
  if (next !== shown) setShown(next)
  return enabled === false ? undefined : next
}
