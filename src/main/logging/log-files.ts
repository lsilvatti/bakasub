import { createReadStream, existsSync, renameSync, rmSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { readFile } from 'node:fs/promises'
import { parse, join } from 'node:path'
import type { JobLogExcerpt, LogEntry, LogLevel } from '../../shared/ipc-contract'
import { LOG_LEVELS, parseLogLine } from './log-entry'

const archivePath = (file: string, n: number): string => {
  const p = parse(file)
  return join(p.dir, `${p.name}.${n}${p.ext}`)
}

/**
 * Size-based rotation for electron-log's `archiveLogFn`: `main.log` -> `main.1.log` -> … and
 * the oldest beyond `keep` files in total is deleted. Synchronous: electron-log writes sync.
 */
export function rotateLogs(file: string, keep: number): void {
  const oldest = archivePath(file, keep - 1)
  if (existsSync(oldest)) rmSync(oldest, { force: true })
  for (let n = keep - 2; n >= 1; n--) {
    const from = archivePath(file, n)
    if (existsSync(from)) renameSync(from, archivePath(file, n + 1))
  }
  if (existsSync(file)) renameSync(file, archivePath(file, 1))
}

/** Current file first, then the archives that exist (newest to oldest). */
export function archiveFiles(file: string, keep: number): string[] {
  const out = existsSync(file) ? [file] : []
  for (let n = 1; n < keep; n++) {
    const p = archivePath(file, n)
    if (existsSync(p)) out.push(p)
  }
  return out
}

export interface TailQuery {
  limit: number
  keep: number
  minLevel?: LogLevel
  scopes?: readonly string[]
  jobId?: string
}

/**
 * Last `limit` entries matching the filter, oldest first, reading the current file and then the
 * archives. Files are at most a few MB, so each one is read whole.
 */
export async function readLogTail(file: string, q: TailQuery): Promise<LogEntry[]> {
  const min = LOG_LEVELS.indexOf(q.minLevel ?? 'debug')
  const match = (e: LogEntry): boolean =>
    LOG_LEVELS.indexOf(e.level) >= min &&
    (!q.scopes || q.scopes.includes(e.scope)) &&
    (!q.jobId || e.jobId === q.jobId)

  const newestFirst: LogEntry[] = []
  for (const path of archiveFiles(file, q.keep)) {
    const text = await readFile(path, 'utf8').catch(() => '')
    const lines = text.split('\n')
    for (let i = lines.length - 1; i >= 0 && newestFirst.length < q.limit; i--) {
      const e = parseLogLine(lines[i])
      if (e && match(e)) newestFirst.push(e)
    }
    if (newestFirst.length >= q.limit) break
  }
  return newestFirst.reverse()
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export interface LogExportOptions {
  keep: number
  home: string
  redactor: { text(s: string): string }
  /** Restrict export to entries from this job (files are still scanned, non-matching lines dropped). */
  jobId?: string
}

/** Per-line scrubber: secrets redacted again, home folder (raw, `/` and JSON-escaped) -> `~`. */
export function lineScrubber(o: LogExportOptions): (line: string) => string {
  const home = o.home.replace(/[\\/]+$/, '')
  const patterns =
    home.length > 1
      ? [...new Set([home, home.replaceAll('\\', '/'), home.replaceAll('\\', '\\\\')])]
          .sort((a, b) => b.length - a.length)
          .map((v) => new RegExp(escapeRe(v), 'gi'))
      : []
  return (line) => {
    let text = o.redactor.text(line)
    for (const re of patterns) text = text.replace(re, '~')
    return text
  }
}

/**
 * All log files, oldest first, as redacted chunks (one per line, newline included). Reads each
 * file as a stream and scrubs line by line, so memory stays flat and the event loop is not held
 * by one 25 MB string. Unreadable files are skipped.
 */
export async function* streamLogsForExport(
  file: string,
  o: LogExportOptions
): AsyncGenerator<string> {
  const scrub = lineScrubber(o)
  const wanted = o.jobId
  for (const path of archiveFiles(file, o.keep).reverse()) {
    const input = createReadStream(path, { encoding: 'utf8' })
    const rl = createInterface({ input, crlfDelay: Infinity })
    try {
      for await (const line of rl) {
        if (wanted && !(line.includes(wanted) && parseLogLine(line)?.jobId === wanted)) continue
        yield `${scrub(line)}\n`
      }
    } catch {
      // File rotated away or unreadable: keep what was sent.
    } finally {
      rl.close()
      input.destroy()
    }
  }
}

/** All log files as one text (desktop save-to-file path); see `streamLogsForExport`. */
export async function readLogsForExport(file: string, o: LogExportOptions): Promise<string> {
  let text = ''
  for await (const chunk of streamLogsForExport(file, o)) text += chunk
  return text
}

/** Time of the first entry in a file (it is the oldest one); `null` when none can be read. */
async function firstEntryTime(path: string): Promise<string | null> {
  const input = createReadStream(path, { encoding: 'utf8' })
  const rl = createInterface({ input, crlfDelay: Infinity })
  try {
    for await (const line of rl) {
      const e = parseLogLine(line)
      if (e) return e.time
    }
  } catch {
    // Unreadable: no answer.
  } finally {
    rl.close()
    input.destroy()
  }
  return null
}

/**
 * Whether the log files still hold everything logged since `since`. Rotation only drops lines
 * once all `keep` files exist, so fewer files means nothing was lost; otherwise the oldest file
 * must start no later than `since`. `null` = cannot tell.
 */
export async function logsCover(file: string, keep: number, since: Date): Promise<boolean | null> {
  const files = archiveFiles(file, keep)
  if (files.length < keep) return true
  const oldest = await firstEntryTime(files[files.length - 1])
  if (!oldest) return null
  return oldest <= since.toISOString()
}

export const EXCERPT_MAX_LINES = 50
export const EXCERPT_MAX_BYTES = 16 * 1024

export interface ExcerptOptions {
  keep: number
  home: string
  redactor: { text(s: string): string }
  maxLines?: number
  maxBytes?: number
}

/**
 * The last `warn`/`error` lines of one job, capped by lines and bytes (the newest are kept),
 * scrubbed like an export. One JSON line per entry.
 */
export async function collectLogExcerpt(
  file: string,
  jobId: string,
  o: ExcerptOptions
): Promise<JobLogExcerpt> {
  const maxLines = o.maxLines ?? EXCERPT_MAX_LINES
  const maxBytes = o.maxBytes ?? EXCERPT_MAX_BYTES
  const scrub = lineScrubber(o)
  const entries = await readLogTail(file, {
    limit: maxLines + 1,
    keep: o.keep,
    minLevel: 'warn',
    jobId
  })
  let truncated = entries.length > maxLines
  const lines = entries.slice(-maxLines).map((e) => scrub(JSON.stringify(e)))
  let bytes = lines.reduce((n, l) => n + Buffer.byteLength(l) + 1, 0)
  while (lines.length > 1 && bytes > maxBytes) {
    bytes -= Buffer.byteLength(lines.shift()!) + 1
    truncated = true
  }
  // A single entry bigger than the cap: cut its text rather than keep an unbounded line.
  if (lines.length === 1 && Buffer.byteLength(lines[0]) > maxBytes) {
    lines.length = 0
    truncated = true
  }
  return { lines, truncated }
}
