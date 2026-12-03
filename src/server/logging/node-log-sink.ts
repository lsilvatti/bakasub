import { appendFileSync, mkdirSync, statSync } from 'node:fs'
import { dirname } from 'node:path'
import type { LogEntry, LogLevel } from '../../shared/ipc-contract'
import { currentJobId } from '../../main/logging/job-context'
import { LOG_LEVELS, serializeEntry, toLogEntry } from '../../main/logging/log-entry'
import { rotateLogs } from '../../main/logging/log-files'
import { LogStream } from '../../main/logging/log-stream'
import type { LogSink } from '../../main/logging/logger'
import type { Redactor } from '../../main/logging/redact'

export interface NodeLogSinkOptions {
  /** `<data>/logs/main.log`; read back by `logs:tail` and `logs:export`. */
  file: string
  keep: number
  maxBytes: number
  level: 'info' | 'debug'
  redactor: Redactor
  /** Batches for the `logs:entry` event, only while someone watches. */
  emitEntries: (batch: LogEntry[]) => void
  /** Defaults to `process.stdout.write`. */
  stdout?: (line: string) => void
  now?: () => Date
}

/**
 * Server log sink: every entry is one JSON line (`LogEntry`, the same shape as the desktop's
 * file) on stdout for `docker logs`, and in the rotated log file the Logs screen reads. Secrets
 * are redacted before either sees them. Logging never throws.
 */
export class NodeLogSink implements LogSink {
  private min: number
  private size: number
  readonly stream: LogStream
  private readonly stdout: (line: string) => void
  private readonly now: () => Date

  constructor(private readonly o: NodeLogSinkOptions) {
    this.min = LOG_LEVELS.indexOf(o.level)
    this.stream = new LogStream(o.emitEntries)
    this.stdout = o.stdout ?? ((line) => void process.stdout.write(line))
    this.now = o.now ?? (() => new Date())
    mkdirSync(dirname(o.file), { recursive: true })
    try {
      this.size = statSync(o.file).size
    } catch {
      this.size = 0
    }
  }

  setLevel(level: 'info' | 'debug'): void {
    this.min = LOG_LEVELS.indexOf(level)
  }

  write(level: LogLevel, scope: string, data: unknown[]): void {
    if (LOG_LEVELS.indexOf(level) < this.min) return
    try {
      const entry = toLogEntry({
        date: this.now(),
        level,
        scope,
        data: data.map((d) => this.o.redactor.value(d)),
        jobId: currentJobId()
      })
      const line = `${serializeEntry(entry)}\n`
      this.stdout(line)
      this.append(line)
      this.stream.publish(entry)
    } catch {
      // A full disk or a closed stdout must not take a job down with it.
    }
  }

  /**
   * One entry on stdout only, unredacted: never in the log file, the Logs screen or an export.
   * For a secret the operator must read once in `docker logs` (the first-boot login token).
   */
  writeStdoutOnly(level: LogLevel, scope: string, message: string): void {
    try {
      const entry = toLogEntry({ date: this.now(), level, scope, data: [message] })
      this.stdout(`${serializeEntry(entry)}\n`)
    } catch {
      // Same rule as `write`: logging never throws.
    }
  }

  private append(line: string): void {
    const bytes = Buffer.byteLength(line)
    if (this.size > 0 && this.size + bytes > this.o.maxBytes) {
      rotateLogs(this.o.file, this.o.keep)
      this.size = 0
    }
    appendFileSync(this.o.file, line)
    this.size += bytes
  }
}
