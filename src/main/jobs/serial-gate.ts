import { AppError } from '../errors'

export interface SerialGate {
  /**
   * Roda `fn` quando chegar a vez (FIFO). `onWait`: chamado antes de esperar, só se outra tarefa
   * estiver na frente. Cancelado enquanto espera: rejeita com `CANCELLED` sem rodar e sem segurar
   * a fila.
   */
  run<T>(signal: AbortSignal, fn: () => Promise<T>, onWait?: () => void): Promise<T>
}

const cancelled = (): AppError => new AppError('CANCELLED', 'Job cancelled')

/** Uma tarefa por vez, dentro do processo. */
export function createSerialGate(): SerialGate {
  let tail: Promise<void> = Promise.resolve()
  /** Tarefas na fila ou rodando. */
  let pending = 0
  return {
    async run(signal, fn, onWait) {
      if (signal.aborted) throw cancelled()
      if (pending > 0) onWait?.()
      pending++
      const prev = tail
      let release!: () => void
      tail = new Promise<void>((r) => (release = r))
      try {
        await new Promise<void>((resolve, reject) => {
          const onAbort = (): void => reject(cancelled())
          signal.addEventListener('abort', onAbort, { once: true })
          void prev.then(() => {
            signal.removeEventListener('abort', onAbort)
            resolve()
          })
        })
      } catch (err) {
        // Cancelado na espera: passa a vez quando a anterior terminar, sem rodar.
        pending--
        void prev.then(release)
        throw err
      }
      try {
        return await fn()
      } finally {
        pending--
        release()
      }
    }
  }
}

/**
 * Extração de legendas, uma por vez no app: o `mkvextract`/ffmpeg lê o vídeo inteiro, e duas
 * leituras simultâneas disputam o disco (num HD ou na rede, ficam mais lentas que em série).
 */
export const extractionGate: SerialGate = createSerialGate()
