/** Independent cleanup task; a failure here does not block subsequent tasks. */
export interface MaintenanceTask {
  readonly name: string
  run(): Promise<unknown>
}

export interface PeriodicMaintenanceOptions {
  readonly tasks: readonly MaintenanceTask[]
  /** When true, defers the run by `retryMs` to avoid competing with active jobs for disk/DB. */
  readonly isBusy: () => boolean
  /** Delay before the first run after `start()` (startup already ran initial cleanup). */
  readonly firstDelayMs: number
  /** Delay between completed runs. */
  readonly intervalMs: number
  /** Retry delay after a run is deferred because the queue is busy. */
  readonly retryMs: number
  readonly log: {
    info(m: string): void
    warn(m: string, e?: unknown): void
  }
}

/**
 * Periodic cleanup for long-lived processes (headless server): runs tasks sequentially while
 * the queue is idle. Uses a single `unref()` timer so it never keeps the event loop alive;
 * `dispose()` cancels the next tick and awaits any in-flight run so the DB won't close mid-DELETE.
 */
export class PeriodicMaintenance {
  private timer: ReturnType<typeof setTimeout> | null = null
  private running: Promise<void> | null = null
  private disposed = false

  constructor(private readonly o: PeriodicMaintenanceOptions) {}

  start(): void {
    if (this.disposed || this.timer || this.running) return
    this.schedule(this.o.firstDelayMs)
  }

  /**
   * Runs one pass immediately. Returns `false` if skipped (busy, already running, or disposed).
   * Exposed for tests; the timer invokes this same method.
   */
  async runOnce(): Promise<boolean> {
    if (this.disposed || this.running || this.o.isBusy()) return false
    this.running = this.runTasks()
    try {
      await this.running
    } finally {
      this.running = null
    }
    return true
  }

  async dispose(): Promise<void> {
    this.disposed = true
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    await this.running
  }

  private schedule(ms: number): void {
    if (this.disposed) return
    this.timer = setTimeout(() => {
      this.timer = null
      void this.runOnce().then((ran) => this.schedule(ran ? this.o.intervalMs : this.o.retryMs))
    }, ms)
    this.timer.unref()
  }

  private async runTasks(): Promise<void> {
    for (const task of this.o.tasks) {
      if (this.disposed) return
      try {
        const out = await task.run()
        this.o.log.info(
          `maintenance: ${task.name} done${typeof out === 'number' ? ` (${out} removed)` : ''}`
        )
      } catch (err) {
        this.o.log.warn(`maintenance: ${task.name} failed`, err)
      }
    }
  }
}
