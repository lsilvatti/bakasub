import { rename } from 'node:fs/promises'
import { AppError } from '../errors'

/** Erros de um arquivo aberto por outro programa (no Windows, também antivírus e indexador). */
const LOCKED = new Set(['EBUSY', 'EPERM', 'EACCES'])

export interface ReplaceOptions {
  platform?: string
  /** Esperas entre as tentativas: um player ou o antivírus costumam soltar o arquivo logo. */
  delays?: readonly number[]
  wait?: (ms: number) => Promise<void>
  rename?: (from: string, to: string) => Promise<void>
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const codeOf = (err: unknown): string => (err as NodeJS.ErrnoException | null)?.code ?? ''

/**
 * `rename` atômico por cima de `to`, com novas tentativas quando o destino está preso. Esgotadas,
 * vira um erro que a UI explica: `FILE_IN_USE` (aberto em outro programa) ou
 * `OUTPUT_NOT_WRITABLE` (sem permissão de escrita na pasta, fora do Windows).
 */
export async function replaceFile(from: string, to: string, o: ReplaceOptions = {}): Promise<void> {
  const platform = o.platform ?? process.platform
  const win = platform === 'win32'
  const delays = o.delays ?? (win ? [200, 500, 1000, 2000, 3000] : [200, 500])
  const doRename = o.rename ?? rename
  const wait = o.wait ?? sleep
  for (let attempt = 0; ; attempt++) {
    try {
      await doRename(from, to)
      return
    } catch (err) {
      const code = codeOf(err)
      // Fora do Windows, EPERM/EACCES é permissão: esperar não muda nada.
      const retryable = code === 'EBUSY' || (win && LOCKED.has(code))
      const delay = delays[attempt]
      if (retryable && delay !== undefined) {
        await wait(delay)
        continue
      }
      if (retryable) throw new AppError('FILE_IN_USE', `${to} is in use (${code})`)
      if (code === 'EPERM' || code === 'EACCES')
        throw new AppError('OUTPUT_NOT_WRITABLE', `Cannot write ${to} (${code})`)
      throw err
    }
  }
}
