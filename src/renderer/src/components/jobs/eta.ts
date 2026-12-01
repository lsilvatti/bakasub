import type { JobProgress } from '@shared/ipc-contract'

/** Lines the AI must have translated, and seconds of work, before an estimate is worth showing. */
const MIN_LINES = 5
const MIN_ELAPSED_MS = 5_000

/**
 * Time left for the translation, from the pace since the job started. Lines from the cache are
 * left out of the pace (they come back at once). `null` while there is too little to go on.
 */
export function remainingMs(
  tr: NonNullable<JobProgress['translation']>,
  startedAt: string | null,
  now: number
): number | null {
  const left = tr.total - tr.done
  const translated = tr.done - tr.cached
  const elapsed = startedAt ? now - Date.parse(startedAt) : NaN
  if (left <= 0 || translated < MIN_LINES || !(elapsed >= MIN_ELAPSED_MS)) return null
  return (left * elapsed) / translated
}

export type EtaText =
  | { key: 'jobs.eta.lessThanMinute' }
  | { key: 'jobs.eta.minutes'; count: number }
  | { key: 'jobs.eta.hours'; hours: number; minutes: number }
  | { key: 'jobs.eta.hoursOnly'; hours: number }

/** Rounds to the minute ("about 1 min"); under 30 seconds says so. */
export function etaText(ms: number): EtaText {
  const minutes = Math.round(ms / 60_000)
  if (minutes < 1) return { key: 'jobs.eta.lessThanMinute' }
  if (minutes < 60) return { key: 'jobs.eta.minutes', count: minutes }
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest === 0
    ? { key: 'jobs.eta.hoursOnly', hours }
    : { key: 'jobs.eta.hours', hours, minutes: rest }
}
