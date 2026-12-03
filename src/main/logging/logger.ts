import type { LogLevel } from '../../shared/ipc-contract'
import { redactor } from './secrets'

export { redactor }

/** Files kept in total: `main.log` + `main.1.log` … `main.4.log`. */
export const LOG_FILES_KEPT = 5
/** Size at which the current file is rotated. */
export const MAX_LOG_BYTES = 5 * 1024 * 1024

/**
 * Where log calls end up. The host installs one at boot: the desktop wires electron-log
 * (`electron-logger.ts`), the server writes JSON lines to stdout and the log file
 * (`src/server/logging`). Redaction, the job id and the live feed are the sink's job.
 */
export interface LogSink {
  write(level: LogLevel, scope: string, data: unknown[]): void
}

export interface ScopedLogger {
  debug(...data: unknown[]): void
  info(...data: unknown[]): void
  warn(...data: unknown[]): void
  error(...data: unknown[]): void
}

/** Before a host installs its sink (or in tests): the console. Never reaches a file. */
const consoleSink: LogSink = {
  write(level, scope, data) {
    const out = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log
    out(`[${scope}]`, ...data.map((d) => redactor.value(d)))
  }
}

let sink: LogSink = consoleSink

/** Must run before any other module logs. */
export function setLogSink(next: LogSink): void {
  sink = next
}

const scoped = (scope: string): ScopedLogger => ({
  debug: (...data) => sink.write('debug', scope, data),
  info: (...data) => sink.write('info', scope, data),
  warn: (...data) => sink.write('warn', scope, data),
  error: (...data) => sink.write('error', scope, data)
})

/**
 * Host-agnostic scoped loggers: no `electron` here, so the same modules run in the desktop
 * Main and in the headless server.
 */
export const logger = {
  app: scoped('app'),
  db: scoped('db'),
  ipc: scoped('ipc'),
  http: scoped('http'),
  sidecar: scoped('sidecar'),
  llm: scoped('llm'),
  jobs: scoped('jobs'),
  renderer: scoped('renderer')
}
