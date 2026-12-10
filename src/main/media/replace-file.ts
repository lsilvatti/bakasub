import { rename } from 'node:fs/promises'
import { AppError } from '../errors'

/** Errors indicating a file held open by another process (on Windows, also antivirus/indexer). */
const LOCKED = new Set(['EBUSY', 'EPERM', 'EACCES'])

export interface ReplaceOptions {
  platform?: string
  /** Backoff delays between retries: media players and antivirus usually release the lock quickly. */
  delays?: readonly number[]
  wait?: (ms: number) => Promise<void>
  rename?: (from: string, to: string) => Promise<void>
}

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const codeOf = (err: unknown): string => (err as NodeJS.ErrnoException | null)?.code ?? ''

/**
 * Atomically renames `from` over `to`, retrying while the target is locked. When retries are
 * exhausted, maps to UI-facing errors: `FILE_IN_USE` (locked by another process) or
 * `OUTPUT_NOT_WRITABLE` (missing write permissions on non-Windows).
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
      // Outside Windows, EPERM/EACCES means a permission error; waiting will not help.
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
