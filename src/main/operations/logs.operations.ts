import { homedir } from 'node:os'
import { dirname } from 'node:path'
import { writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { readLogTail, readLogsForExport, streamLogsForExport } from '../logging/log-files'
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

export function suggestedLogFilename(now = new Date()): string {
  return `bakasub-logs-${now.toISOString().slice(0, 10)}.log`
}

export function streamLogsText(logs: Pick<LogAccess, 'file' | 'keep'>): AsyncGenerator<string> {
  return streamLogsForExport(logs.file(), { keep: logs.keep, home: homedir(), redactor })
}

export async function exportLogsText(logs: Pick<LogAccess, 'file' | 'keep'>): Promise<string> {
  return readLogsForExport(logs.file(), {
    keep: logs.keep,
    home: homedir(),
    redactor
  })
}

export function logOperations(deps: {
  logs: LogAccess
  opener: Pick<ExternalOpener, 'openPath'>
  language: () => Promise<UiLanguage>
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
        jobId: z.string().min(1).max(64).optional()
      }),
      handle: (q) => readLogTail(logs.file(), { ...q, limit: q.limit ?? 500, keep: logs.keep })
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
      handle: async (_input, ctx) => {
        const path = await ctx.files.saveFile({
          title: dialogText(await deps.language()).exportLogs,
          defaultPath: suggestedLogFilename(),
          filters: [{ name: 'Log', extensions: ['log', 'txt'] }]
        })
        if (!path) return { path: null }
        const text = await exportLogsText(logs)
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
