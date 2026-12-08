import { useEffect, useRef, useState } from 'react'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { Download, FolderOpen, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { LogEntry, LogLevel } from '@shared/ipc-contract'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Switch } from '@renderer/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { useJob } from '@renderer/data/jobs'
import { LOG_LEVELS, matchesLog, useLiveLogs } from '@renderer/data/logs'
import { errorMessage } from '@renderer/i18n/error-message'
import { unwrap } from '@renderer/lib/ipc'
import { isWebApp } from '@renderer/lib/runtime'

const TONE: Record<LogLevel, 'muted' | 'primary' | 'warning' | 'destructive'> = {
  debug: 'muted',
  info: 'muted',
  warn: 'warning',
  error: 'destructive'
}
const ALL = '*'

const clock = (iso: string): string => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString(undefined, { hour12: false })
}

/**
 * Log viewer: history + live feed, filtered by level and area on screen. `?job=` (from the queue)
 * loads that job's lines from every rotated file instead of the global tail.
 */
export function LogsPage(): React.JSX.Element {
  const { t } = useTranslation()
  const { job } = useSearch({ from: '/shell/logs' })
  const navigate = useNavigate({ from: '/logs' })
  const [live, setLive] = useState(true)
  const [minLevel, setMinLevel] = useState<LogLevel>('info')
  const [scope, setScope] = useState<string | null>(null)
  const [exporting, setExporting] = useState(false)
  const jobId = job ?? null
  const { entries, loading, error } = useLiveLogs(live, jobId)
  // Opened for a job ("Show logs"): its warnings and errors first, once its history is in. A job
  // that went fine has none, and a warning-only view would hide all of its lines.
  const [levelSetFor, setLevelSetFor] = useState<string | null>(null)
  if (jobId && !loading && levelSetFor !== jobId) {
    setLevelSetFor(jobId)
    setMinLevel(entries.some((e) => e.level === 'warn' || e.level === 'error') ? 'warn' : 'info')
  }
  const shown = entries.filter((e) => matchesLog(e, { minLevel, scope, jobId }))
  const scopes = [...new Set(entries.map((e) => e.scope))].sort()
  const logBox = useRef<HTMLDivElement>(null)

  // Follow new lines while live, like `tail -f`. Scrolls the log box itself, vertically only:
  // `scrollIntoView` also moved `scrollLeft` and every ancestor, clipping the start of each line.
  useEffect(() => {
    const box = logBox.current
    if (live && box) box.scrollTop = box.scrollHeight
  }, [shown.length, live])

  const fail = (err: unknown): void => void toast.error(errorMessage(err))

  return (
    <div className="flex h-full min-h-0 flex-col gap-3 px-3 py-4 sm:px-6 sm:py-7">
      <div className="flex flex-wrap items-start gap-3">
        <div className="grid flex-1 gap-1">
          <h1 className="text-xl font-semibold tracking-tight">{t('pages.logs.title')}</h1>
          <p className="text-sm text-muted-foreground">{t('logsPage.body')}</p>
        </div>
        {/* The log folder only exists on the desktop; export downloads in the browser on the web. */}
        <div className="flex flex-wrap items-center gap-2">
          {isWebApp() ? null : (
            <Button onClick={() => unwrap(window.api.logs.openFolder()).catch(fail)}>
              <FolderOpen aria-hidden />
              {t('logsPage.openFolder')}
            </Button>
          )}
          <Button
            disabled={exporting}
            onClick={() => {
              setExporting(true)
              void unwrap(window.api.logs.export())
                .then((r) => r.path && toast.success(t('logsPage.exported')), fail)
                .finally(() => setExporting(false))
            }}
          >
            <Download aria-hidden />
            {t('logsPage.export')}
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          <Switch checked={live} onCheckedChange={setLive} />
          {t('logsPage.live')}
        </label>
        <Select value={minLevel} onValueChange={(v) => setMinLevel(v as LogLevel)}>
          <SelectTrigger className="h-8 w-full sm:w-48" aria-label={t('logsPage.level')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {LOG_LEVELS.map((l) => (
              <SelectItem key={l} value={l}>
                {t(`logsPage.levels.${l}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={scope ?? ALL} onValueChange={(v) => setScope(v === ALL ? null : v)}>
          <SelectTrigger className="h-8 w-full sm:w-40" aria-label={t('logsPage.scope')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('logsPage.allScopes')}</SelectItem>
            {scopes.map((s) => (
              <SelectItem key={s} value={s}>
                {s}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {jobId ? <JobFilter jobId={jobId} onClear={() => void navigate({ search: {} })} /> : null}
        <span className="ml-auto text-xs text-muted-foreground">
          {t('logsPage.count', { shown: shown.length, count: entries.length })}
        </span>
      </div>

      <div
        ref={logBox}
        className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto rounded-md border bg-card/92 data text-xs"
        role="log"
        aria-live="off"
      >
        {loading ? (
          <p className="p-4 font-sans text-sm text-muted-foreground">{t('logsPage.loading')}</p>
        ) : error ? (
          <p role="alert" className="p-4 font-sans text-sm text-destructive">
            {t('logsPage.loadFailed')} {errorMessage(error)}
          </p>
        ) : jobId && entries.length === 0 ? (
          <p className="p-4 font-sans text-sm text-muted-foreground">{t('logsPage.jobEmpty')}</p>
        ) : shown.length === 0 ? (
          <p className="p-4 font-sans text-sm text-muted-foreground">{t('logsPage.empty')}</p>
        ) : (
          <ul className="min-w-0 divide-y divide-border/60">
            {shown.map((e, i) => (
              <LogLine key={`${e.time}-${i}`} entry={e} />
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/** "Showing job X" chip; the name comes from the job when it still exists, else the short id. */
function JobFilter({ jobId, onClear }: { jobId: string; onClear: () => void }): React.JSX.Element {
  const { t } = useTranslation()
  const { data } = useJob(jobId)
  const name = data?.source ?? jobId.slice(0, 8)
  return (
    <span className="flex max-w-full min-w-0 items-center gap-1 rounded-md border px-2 py-0.5">
      <span className="min-w-0 max-w-80 truncate" title={jobId}>
        {t('logsPage.filteredJob', { name })}
      </span>
      <Button
        size="icon"
        variant="ghost"
        className="size-6"
        onClick={onClear}
        aria-label={t('logsPage.clearJob')}
      >
        <X aria-hidden />
      </Button>
    </span>
  )
}

function LogLine({ entry: e }: { entry: LogEntry }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <li className="grid min-w-0 grid-cols-1 gap-1 px-3 py-1.5">
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 sm:flex-nowrap">
        <span className="shrink-0 text-muted-foreground tabular-nums">{clock(e.time)}</span>
        <Badge tone={TONE[e.level]} className="w-12 shrink-0 justify-center font-sans uppercase">
          {e.level}
        </Badge>
        <span className="min-w-0 truncate text-muted-foreground sm:w-16 sm:shrink-0">
          {e.scope}
        </span>
        <span className="min-w-0 basis-full whitespace-pre-wrap [overflow-wrap:anywhere] sm:flex-1 sm:basis-0">
          {e.msg}
        </span>
        {e.jobId ? (
          <Link
            to="/queue"
            search={{ job: e.jobId }}
            className="shrink-0 font-sans text-primary hover:underline"
          >
            {t('logsPage.job', { id: e.jobId.slice(0, 8) })}
          </Link>
        ) : null}
      </div>
      {e.detail ? (
        <details className="min-w-0 pl-2 sm:pl-[8.5rem]">
          <summary className="cursor-pointer font-sans text-muted-foreground">
            {t('logsPage.details')}
          </summary>
          <pre className="mt-1 max-w-full min-w-0 overflow-x-auto whitespace-pre-wrap [overflow-wrap:anywhere] text-muted-foreground">
            {e.detail}
          </pre>
        </details>
      ) : null}
    </li>
  )
}
