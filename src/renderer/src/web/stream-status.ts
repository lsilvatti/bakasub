/**
 * State of the web UI's event stream (`/api/events`), outside React (`useSyncExternalStore`).
 * `idle` = no stream (desktop, signed out, nobody subscribed); `reconnecting` = the stream
 * dropped and is coming back, so the queue and status may be stale until it does.
 */
export type StreamStatus = 'idle' | 'connected' | 'reconnecting'

type Listener = () => void

export class StreamStatusStore {
  private status: StreamStatus = 'idle'
  private readonly listeners = new Set<Listener>()
  private readonly resyncListeners = new Set<Listener>()

  current = (): StreamStatus => this.status

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** Runs after the stream comes back: events sent while it was down are lost. */
  onResync = (listener: Listener): (() => void) => {
    this.resyncListeners.add(listener)
    return () => void this.resyncListeners.delete(listener)
  }

  set(next: StreamStatus): void {
    if (this.status === next) return
    this.status = next
    for (const l of this.listeners) l()
  }

  resynced(): void {
    for (const l of this.resyncListeners) l()
  }
}

export const streamStatus = new StreamStatusStore()
