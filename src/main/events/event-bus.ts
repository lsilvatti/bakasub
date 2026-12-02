import type { EventChannel, IpcEventContract } from '../../shared/ipc-contract'

export type BusEvent = {
  [C in EventChannel]: { channel: C; payload: IpcEventContract[C] }
}[EventChannel]

/**
 * Push events of the app (job progress, sidecar progress, update state, log feed). Modules emit
 * here; each transport subscribes (the Electron adapter forwards to the windows).
 */
export interface EventBus {
  emit<C extends EventChannel>(channel: C, payload: IpcEventContract[C]): void
  /** Returns the unsubscribe function. */
  subscribe(listener: (event: BusEvent) => void): () => void
}

/**
 * Synchronous in-memory bus. A listener that throws is reported and skipped: one broken
 * subscriber must not break the job or the updater that emitted.
 */
export function createEventBus(
  o: { onListenerError?: (err: unknown, channel: EventChannel) => void } = {}
): EventBus {
  const listeners = new Set<(event: BusEvent) => void>()
  return {
    emit(channel, payload) {
      const event = { channel, payload } as BusEvent
      for (const listener of [...listeners]) {
        try {
          listener(event)
        } catch (err) {
          o.onListenerError?.(err, channel)
        }
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}
