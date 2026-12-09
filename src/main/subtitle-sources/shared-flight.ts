import { AppError } from '../errors'

interface Flight<T> {
  readonly promise: Promise<T>
  readonly controller: AbortController
  /** Chamadores que ainda esperam e podem desistir (os sem `signal` nunca desistem). */
  waiters: number
  /** Há chamador sem `signal`: a tarefa nunca é abortada. */
  pinned: boolean
}

/**
 * Uma tarefa por chave, compartilhada por todos os chamadores simultâneos (single-flight).
 *
 * Cada chamador espera com o seu próprio `signal`: abortar só desiste da espera dele (rejeita
 * com `CANCELLED`). A tarefa recebe um `signal` próprio, abortado apenas quando todos os
 * chamadores desistiram; nesse momento a chave sai do mapa, e o próximo chamador começa uma
 * tarefa nova em vez de herdar uma já abortada.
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
      // Sem chamador vivo para observar a rejeição, ela não pode virar `unhandledRejection`.
      promise.catch(() => undefined)
      this.flights.set(key, created)
      flight = created
    }
    return this.wait(key, flight, signal)
  }

  /** Há tarefa em andamento para a chave. */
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
