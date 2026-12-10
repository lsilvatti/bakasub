import { AppError } from '../errors'

interface Flight<T> {
  readonly promise: Promise<T>
  readonly controller: AbortController
  /** Active waiters that can abort (callers without a `signal` never abort). */
  waiters: number
  /** At least one caller has no `signal`, so the task is never aborted. */
  pinned: boolean
}

/**
 * Single-flight coordinator: shares one in-flight task per key across concurrent callers.
 *
 * Each caller awaits with its own `signal`: aborting only rejects that caller with `CANCELLED`.
 * The underlying task gets its own `signal`, aborted only when all callers have given up; the
 * key is removed immediately so the next caller starts fresh instead of inheriting an aborted run.
 */
export class SharedFlight<K, T> {
  private readonly flights = new Map<K, Flight<T>>()

  run(key: K, task: (signal: AbortSignal) => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) return Promise.reject(cancelled())
    let flight = this.flights.get(key)
    if (!flight) {
      const controller = new AbortController()
      const promise = Promise.resolve()
        .then(() => task(controller.signal))
        .finally(() => {
          if (this.flights.get(key) === created) this.flights.delete(key)
        })
      const created: Flight<T> = { promise, controller, waiters: 0, pinned: false }
      // Prevent unhandledRejection if the flight rejects after all callers have detached.
      promise.catch(() => undefined)
      this.flights.set(key, created)
      flight = created
    }
    return this.wait(key, flight, signal)
  }

  has(key: K): boolean {
    return this.flights.has(key)
  }

  private wait(key: K, f: Flight<T>, signal?: AbortSignal): Promise<T> {
    if (!signal) {
      f.pinned = true
      return f.promise
    }
    f.waiters++
    return new Promise<T>((resolve, reject) => {
      const onAbort = (): void => {
        f.waiters--
        if (f.waiters === 0 && !f.pinned) {
          if (this.flights.get(key) === f) this.flights.delete(key)
          f.controller.abort()
        }
        reject(cancelled())
      }
      signal.addEventListener('abort', onAbort, { once: true })
      f.promise.then(
        (value) => {
          signal.removeEventListener('abort', onAbort)
          resolve(value)
        },
        (err: unknown) => {
          signal.removeEventListener('abort', onAbort)
          reject(err)
        }
      )
    })
  }
}

function cancelled(): AppError {
  return new AppError('CANCELLED', 'OpenSubtitles request cancelled')
}
