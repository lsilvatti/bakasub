const tails = new Map<string, Promise<unknown>>()

const keyOf = (path: string): string => (process.platform === 'win32' ? path.toLowerCase() : path)

/**
 * Serializa, dentro do processo, o trabalho sobre um mesmo arquivo: dois jobs que substituem o
 * mesmo MKV rodam um depois do outro, e o segundo parte do arquivo que o primeiro gravou.
 */
export async function withPathLock<T>(path: string, fn: () => Promise<T>): Promise<T> {
  const key = keyOf(path)
  const prev = tails.get(key) ?? Promise.resolve()
  const run = prev.then(fn, fn)
  const tail = run.catch(() => undefined)
  tails.set(key, tail)
  try {
    return await run
  } finally {
    if (tails.get(key) === tail) tails.delete(key)
  }
}
