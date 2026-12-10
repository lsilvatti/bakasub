import { resolve } from 'node:path'

const tails = new Map<string, Promise<void>>()

const keyOf = (path: string): string => {
  const abs = resolve(path)
  return process.platform === 'win32' ? abs.toLowerCase() : abs
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('Aborted', 'AbortError')
}

/**
 * Serializes in-process work on the same file: two jobs replacing the same MKV run sequentially,
 * so the second reads what the first wrote.
 *
 * With `signal`, a waiting caller aborts immediately without waiting for the lock holder; its queue
 * slot releases once the predecessor finishes, preserving FIFO order for remaining waiters.
 */
export async function withPathLock<T>(
  path: string,
  fn: () => Promise<T>,
  signal?: AbortSignal
): Promise<T> {
  const key = keyOf(path)
  const prev = tails.get(key) ?? Promise.resolve()
  let release!: () => void
  const gate = new Promise<void>((r) => (release = r))
  const tail = prev.then(() => gate)
  tails.set(key, tail)
  void tail.then(() => {
    if (tails.get(key) === tail) tails.delete(key)
  })

  try {
    if (signal) {
      if (signal.aborted) throw abortReason(signal)
      let onAbort!: () => void
      const aborted = new Promise<never>((_, reject) => {
        onAbort = () => reject(abortReason(signal))
        signal.addEventListener('abort', onAbort, { once: true })
      })
      try {
        await Promise.race([prev, aborted])
      } finally {
        signal.removeEventListener('abort', onAbort)
        aborted.catch(() => undefined)
      }
    } else {
      await prev
    }
    return await fn()
  } finally {
    release()
  }
}
