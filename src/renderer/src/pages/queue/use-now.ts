import { useSyncExternalStore } from 'react'

/**
 * One clock for the whole queue: a single `setInterval` runs while at least one row subscribes, so
 * dozens of running jobs and batches don't each keep a timer (and don't tick out of step).
 */
export function createTicker(intervalMs = 1000): {
  subscribe: (listener: () => void) => () => void
  getSnapshot: () => number
  /** Live subscribers; the interval exists only while this is above zero. */
  size: () => number
} {
  const listeners = new Set<() => void>()
  let now = Date.now()
  let timer: ReturnType<typeof setInterval> | null = null
  const tick = (): void => {
    now = Date.now()
    for (const l of listeners) l()
  }
  return {
    subscribe(listener) {
      listeners.add(listener)
      if (timer === null) {
        // The value may be stale after a quiet stretch: refresh before the first tick.
        now = Date.now()
        timer = setInterval(tick, intervalMs)
      }
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0 && timer !== null) {
          clearInterval(timer)
          timer = null
        }
      }
    },
    getSnapshot: () => now,
    size: () => listeners.size
  }
}

const ticker = createTicker()
const noSubscribe = (): (() => void) => () => {}

/** The current time, re-read every second only while `active` (a running job's time keeps moving). */
export function useNow(active: boolean): number {
  return useSyncExternalStore(active ? ticker.subscribe : noSubscribe, ticker.getSnapshot)
}
