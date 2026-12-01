import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { z } from 'zod'
import type { Log } from './types'

const entrySchema = z.object({
  source: z.enum(['system', 'downloaded']),
  path: z.string()
})
const fileSchema = z.object({ tools: z.record(z.string(), entrySchema) })

export type LastUsedEntry = z.infer<typeof entrySchema>

/**
 * `userData/bin/last-used.json`: which copy of each tool worked last. Only used to tell the user
 * what disappeared; it never decides which binary runs.
 */
export class LastUsedStore {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly file: string,
    private readonly log: Log
  ) {}

  async read(): Promise<Record<string, LastUsedEntry>> {
    try {
      const parsed = fileSchema.safeParse(JSON.parse(await readFile(this.file, 'utf8')))
      if (parsed.success) return parsed.data.tools
      this.log.warn('last-used.json inválido, ignorando', parsed.error.message)
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT')
        this.log.warn('last-used.json ilegível', err)
    }
    return {}
  }

  /** Merges `entries` (serialized, atomic). Best-effort: a read-only disk only loses the notice. */
  record(entries: Record<string, LastUsedEntry>): Promise<void> {
    const run = async (): Promise<void> => {
      const current = await this.read()
      const changed = Object.entries(entries).some(
        ([name, e]) => current[name]?.path !== e.path || current[name]?.source !== e.source
      )
      if (!changed) return
      await mkdir(dirname(this.file), { recursive: true })
      const tmp = `${this.file}.tmp`
      await writeFile(tmp, JSON.stringify({ tools: { ...current, ...entries } }, null, 2))
      await rename(tmp, this.file)
    }
    const next = this.queue.then(run).catch((err) => this.log.warn('last-used.json não salvo', err))
    this.queue = next
    return next
  }
}
