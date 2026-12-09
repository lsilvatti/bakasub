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
 * Serializa, dentro do processo, o trabalho sobre um mesmo arquivo: dois jobs que substituem o
 * mesmo MKV rodam um depois do outro, e o segundo parte do arquivo que o primeiro gravou.
 *
 * Com `signal`, quem ainda espera a vez sai na hora ao abortar (sem esperar o detentor do lock);
 * o lugar na fila é liberado assim que o detentor anterior termina, então a ordem dos demais
 * não se perde.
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
