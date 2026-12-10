import { useEffect, useMemo, useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import type { JobLogExcerpt, LogEntry, LogLevel } from '@shared/ipc-contract'
import { unwrap } from '@renderer/lib/ipc'
import { qk } from './query-keys'

export const LOG_LEVELS: readonly LogLevel[] = ['debug', 'info', 'warn', 'error']
const RANK: Record<LogLevel, number> = { debug: 0, info: 1, warn: 2, error: 3 }
/** Lines kept on screen (tail + live). */
export const MAX_LOG_LINES = 2000
/** History loaded for the general view (newest lines of every job). */
export const GENERAL_TAIL_LINES = 1000

/** A log line with an id that stays the same while it is on screen (React key, scroll anchor). */
export interface LogLine extends LogEntry {
  id: number
}

// Module-wide so two hook instances (or a job switch) never hand out the same id twice.
let nextLogId = 0
/** Tags lines with increasing ids, once, when they enter the store. */
export const withLogIds = (lines: readonly LogEntry[]): LogLine[] =>
  lines.map((e) => ({ ...e, id: nextLogId++ }))

/** Keeps the newest {@link MAX_LOG_LINES}; the lines kept are the same objects (memoized rows). */
export const appendLogs = (prev: LogLine[], added: LogLine[]): LogLine[] =>
  added.length === 0 ? prev : [...prev, ...added].slice(-MAX_LOG_LINES)

export interface LogFilter {
  minLevel: LogLevel
  scope: string | null
  jobId: string | null
  /** Free text, matched case-insensitively against message, level and area. */
  query?: string
}

const contains = (haystack: string, needle: string): boolean =>
  haystack.toLowerCase().includes(needle)

export const matchesLog = (e: LogEntry, f: LogFilter): boolean => {
  if (RANK[e.level] < RANK[f.minLevel]) return false
  if (f.scope !== null && e.scope !== f.scope) return false
  if (f.jobId !== null && e.jobId !== f.jobId) return false
  const q = f.query?.trim().toLowerCase()
  if (!q) return true
  return contains(e.msg, q) || contains(e.level, q) || contains(e.scope, q)
}

/**
 * History, then live lines, each with a stable {@link LogLine.id} (`logs:watch` on while mounted
 * and `live`).
 *
 * - `jobId === null`: the last {@link GENERAL_TAIL_LINES} lines of every job.
 * - `jobId` set: the Main filters by job across every rotated file, so an old job is complete
 *   (up to {@link MAX_LOG_LINES}) instead of being whatever survived in the global tail. Live
 *   lines of other jobs are dropped on arrival.
 *
 * Always `minLevel: 'debug'`: level and area are filtered on screen, so changing them never
 * loses lines. Live lines that arrive while the history is loading are kept and appended after
 * it (those already in it, by time, are skipped).
 */
export function useLiveLogs(
  live: boolean,
  jobId: string | null = null
): {
  entries: LogLine[]
  loading: boolean
  error: unknown
} {
  const [entries, setEntries] = useState<LogLine[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>(null)
  // Live lines received while the history request is in flight (null once it resolved).
  const pending = useRef<LogEntry[] | null>(null)
  const jobRef = useRef(jobId)
  // Another job (or none): start over, during render so the old lines never flash.
  const [loadedFor, setLoadedFor] = useState(jobId)
  if (loadedFor !== jobId) {
    setLoadedFor(jobId)
    setEntries([])
    setError(null)
    setLoading(true)
  }

  useEffect(() => {
    jobRef.current = jobId
    let cancelled = false
    pending.current = []
    const query = jobId
      ? { jobId, limit: MAX_LOG_LINES, minLevel: 'debug' as const }
      : { limit: GENERAL_TAIL_LINES, minLevel: 'debug' as const }
    unwrap(window.api.logs.tail(query)).then(
      ({ entries: tail }) => {
        if (cancelled) return
        const last = tail.at(-1)?.time ?? ''
        const arrived = (pending.current ?? []).filter((e) => e.time > last)
        pending.current = null
        setEntries(withLogIds([...tail, ...arrived].slice(-MAX_LOG_LINES)))
        setLoading(false)
      },
      (err: unknown) => {
        if (cancelled) return
        pending.current = null
        setError(err)
        setLoading(false)
      }
    )
    return () => {
      cancelled = true
    }
  }, [jobId])

  useEffect(() => {
    if (!live) return
    void window.api.logs.watch(true)
    const off = window.api.events.on('logs:entry', (batch) => {
      const job = jobRef.current
      const mine = job ? batch.filter((e) => e.jobId === job) : batch
      if (mine.length === 0) return
      if (pending.current) pending.current.push(...mine)
      else {
        const tagged = withLogIds(mine)
        setEntries((prev) => appendLogs(prev, tagged))
      }
    })
    return () => {
      off()
      void window.api.logs.watch(false)
    }
  }, [live])

  return { entries, loading, error }
}

/**
 * One job's lines for its inspector, read when asked for (the section is open) and again every
 * few seconds while `follow` is true (job still running). `complete` is false once the rotation
 * dropped the start of the job's lines.
 */
export function useJobLogs(
  jobId: string,
  minLevel: LogLevel,
  follow: boolean
): { entries: LogLine[]; complete: boolean | null; loading: boolean; error: unknown } {
  const query = useQuery({
    queryKey: qk.logs.job(jobId, minLevel),
    queryFn: () => unwrap(window.api.logs.tail({ jobId, minLevel, limit: MAX_LOG_LINES })),
    refetchInterval: follow ? 3000 : false
  })
  const tail = query.data?.entries
  const entries = useMemo(() => withLogIds(tail ?? []), [tail])
  return {
    entries,
    complete: query.data?.complete ?? null,
    loading: query.isPending,
    error: query.error
  }
}

/** The saved warn/error summary as log lines; a line that is not JSON shows as plain text. */
export const excerptLines = (excerpt: JobLogExcerpt): LogLine[] =>
  withLogIds(
    excerpt.lines.map((raw): LogEntry => {
      try {
        const e = JSON.parse(raw) as Partial<LogEntry>
        if (typeof e.msg === 'string' && typeof e.level === 'string')
          return { time: '', scope: '', ...e, msg: e.msg, level: e.level } as LogEntry
      } catch {
        // Not JSON: keep the text as it was saved.
      }
      return { time: '', level: 'warn', scope: '', msg: raw }
    })
  )
