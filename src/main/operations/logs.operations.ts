import { homedir } from 'node:os'
import { dirname } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { z } from 'zod'
import type { JobLogExcerpt } from '../../shared/ipc-contract'
import {
  collectLogExcerpt,
  logsCover,
  readLogTail,
  readLogsForExport,
  streamLogsForExport
} from '../logging/log-files'
import { RateLimiter } from '../logging/log-stream'
import { redactor } from '../logging/secrets'
import { dialogText } from '../services/dialog-texts'
import type { UiLanguage } from '../services/ui-language'
import { defineOperation, type AnyOperation } from './operation'
import type { ExternalOpener } from './ports'

/** The log files and the live feed, owned by the host's logger (`logging/logger.ts`). */
export interface LogAccess {
  /** Current log file; rotated siblings sit next to it. */
  file(): string
  /** Files kept in total, current one included. */
  keep: number
  /** Starts/stops the batched `logs:entry` feed. */
  watch(on: boolean): void
  /** Scope for errors the renderer reports. */
  renderer: { warn(...args: unknown[]): void; error(...args: unknown[]): void }
}

const Level = z.enum(['debug', 'info', 'warn', 'error'])

export function suggestedLogFilename(now = new Date(), jobId?: string): string {
  const day = now.toISOString().slice(0, 10)
  return jobId ? `bakasub-logs-${jobId.slice(0, 8)}-${day}.log` : `bakasub-logs-${day}.log`
}

export function streamLogsText(
  logs: Pick<LogAccess, 'file' | 'keep'>,
  jobId?: string
): AsyncGenerator<string> {
  return streamLogsForExport(logs.file(), {
    keep: logs.keep,
    home: homedir(),
    redactor,
    ...(jobId ? { jobId } : {})
  })
}

export async function exportLogsText(
  logs: Pick<LogAccess, 'file' | 'keep'>,
  jobId?: string
): Promise<string> {
  return readLogsForExport(logs.file(), {
    keep: logs.keep,
    home: homedir(),
    redactor,
    ...(jobId ? { jobId } : {})
  })
}

/** Summary of a job's warnings and errors, for the manager to store when the job ends. */
export function jobLogExcerpt(
  logs: Pick<LogAccess, 'file' | 'keep'>,
  jobId: string
): Promise<JobLogExcerpt> {
  return collectLogExcerpt(logs.file(), jobId, { keep: logs.keep, home: homedir(), redactor })
}

export const LogJobId = z.string().min(1).max(64)

export function logOperations(deps: {
  logs: LogAccess
  opener: Pick<ExternalOpener, 'openPath'>
  language: () => Promise<UiLanguage>
  /** Optional: lets `logs:tail({ jobId })` say whether the files still cover the job. */
  jobs?: { createdAt(id: string): Promise<Date | null> }
}): AnyOperation[] {
  const { logs } = deps
  // A render loop throwing on every frame must not fill the disk.
  const limiter = new RateLimiter(20, 60_000)
  return [
    defineOperation('logs:tail', {
      input: z.object({
        limit: z.number().int().min(1).max(2000).optional(),
        minLevel: Level.optional(),
        scopes: z.array(z.string().min(1).max(40)).max(20).optional(),
        jobId: LogJobId.optional()
      }),
      handle: async (q) => {
        const entries = await readLogTail(logs.file(), {
          ...q,
          limit: q.limit ?? 500,
          keep: logs.keep
        })
        const start = q.jobId && deps.jobs ? await deps.jobs.createdAt(q.jobId) : null
        const complete = start ? await logsCover(logs.file(), logs.keep, start) : null
        return { entries, complete }
      }
    }),
    defineOperation('logs:watch', {
      input: z.object({ on: z.boolean() }),
      handle: ({ on }) => {
        logs.watch(on)
        return { watching: on }
      }
    }),
    defineOperation('logs:open-folder', {
      handle: async () => ({ opened: await deps.opener.openPath(dirname(logs.file())) })
    }),
    defineOperation('logs:export', {
      input: z.object({ jobId: LogJobId.optional() }).optional(),
      handle: async (q, ctx) => {
        const path = await ctx.files.saveFile({
          title: dialogText(await deps.language()).exportLogs,
          defaultPath: suggestedLogFilename(new Date(), q?.jobId),
          filters: [{ name: 'Log', extensions: ['log', 'txt'] }]
        })
        if (!path) return { path: null }
        const text = await exportLogsText(logs, q?.jobId)
        await writeFile(path, text, 'utf8')
        return { path }
      }
    }),
    defineOperation('logs:report', {
      input: z.object({
        level: z.enum(['warn', 'error']),
        message: z.string().max(2000),
        stack: z.string().max(8000).optional(),
        source: z.enum(['boundary', 'window', 'promise'])
      }),
      handle: (r) => {
        if (!limiter.take()) return { accepted: false }
        logs.renderer[r.level](`[${r.source}] ${r.message}`, ...(r.stack ? [r.stack] : []))
        return { accepted: true }
      }
    })
  ]
}
