import {
  memo,
  useCallback,
  useDeferredValue,
  useLayoutEffect,
  useMemo,
  useRef,
  useState
} from 'react'
import { Link, useNavigate, useSearch } from '@tanstack/react-router'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ArrowDown, Download, FolderOpen, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { LogLevel } from '@shared/ipc-contract'
import { Disclosure } from '@renderer/components/common/disclosure'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Switch } from '@renderer/components/ui/checkbox'
import { Input } from '@renderer/components/ui/input'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { useJob } from '@renderer/data/jobs'
import {
  LOG_LEVELS,
  matchesLog,
  useLiveLogs,
  type LogLine as LogLineData
} from '@renderer/data/logs'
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
/** Closer than this to the bottom counts as "at the end": new lines keep the view pinned there. */
const FOLLOW_SLACK_PX = 32
/** First guess for a one-line row, before it is measured. */
const ROW_ESTIMATE_PX = 30

/** Time of day in the app language (not the OS locale), so it reads like the rest of the app. */
const clock = (iso: string, locale: string): string => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString(locale, { hour12: false })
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
  const [query, setQuery] = useState('')
  // Typing stays responsive on 2,000 lines: the list filters with the deferred value.
  const deferredQuery = useDeferredValue(query)
  const shown = useMemo(
    () => entries.filter((e) => matchesLog(e, { minLevel, scope, jobId, query: deferredQuery })),
    [entries, minLevel, scope, jobId, deferredQuery]
  )
  const scopes = useMemo(() => [...new Set(entries.map((e) => e.scope))].sort(), [entries])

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
        <Input
          type="search"
          value={query}
          onChange={(ev) => setQuery(ev.target.value)}
          aria-label={t('logsPage.search')}
          placeholder={t('logsPage.searchHint')}
          className="h-8 w-full sm:w-56"
        />
        {jobId ? <JobFilter jobId={jobId} onClear={() => void navigate({ search: {} })} /> : null}
        <span className="ml-auto text-xs text-muted-foreground">
          {t('logsPage.count', { shown: shown.length, count: entries.length })}
        </span>
      </div>

      <LogView
        lines={shown}
        notice={
          loading ? (
            <p className="p-4 font-sans text-sm text-muted-foreground">{t('logsPage.loading')}</p>
          ) : error ? (
            <p role="alert" className="p-4 font-sans text-sm text-destructive">
              {t('logsPage.loadFailed')} {errorMessage(error)}
            </p>
          ) : jobId && entries.length === 0 ? (
            <p className="p-4 font-sans text-sm text-muted-foreground">{t('logsPage.jobEmpty')}</p>
          ) : shown.length === 0 ? (
            <p className="p-4 font-sans text-sm text-muted-foreground">{t('logsPage.empty')}</p>
          ) : null
        }
      />
    </div>
  )
}

/**
 * The log box: only the rows in view (plus a few) are in the DOM, measured as they render so an
 * opened "Details" pushes the rows below it. `notice` (loading, error, empty) replaces the rows.
 */
function LogView({
  lines,
  notice
}: {
  lines: LogLineData[]
  notice: React.ReactNode
}): React.JSX.Element {
  const { t } = useTranslation()
  const logBox = useRef<HTMLDivElement>(null)
  // Follow the end like `tail -f` while the reader is at it; scrolling up stops following.
  const [following, setFollowing] = useState(true)

  // TanStack Virtual hands out fresh functions each render; this component opts out of the
  // compiler's memoization on purpose (rows are memoized by hand, `measureElement` is stable).
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: lines.length,
    getScrollElement: () => logBox.current,
    estimateSize: () => ROW_ESTIMATE_PX,
    getItemKey: (i) => lines[i].id,
    overscan: 8,
    // Scrolled up: lines dropped from the top (past 2,000) must not move what is being read.
    anchorTo: following ? 'start' : 'end'
  })
  const totalSize = virtualizer.getTotalSize()

  // Scrolls the log box itself, vertically only: `scrollIntoView` also moved `scrollLeft` and
  // every ancestor, clipping the start of each line. Runs again when rows are measured, since a
  // measured row can be taller than the estimate.
  useLayoutEffect(() => {
    const box = logBox.current
    if (following && box) box.scrollTop = box.scrollHeight
  }, [following, lines, totalSize])

  const onScroll = useCallback(() => {
    const box = logBox.current
    if (!box) return
    setFollowing(box.scrollHeight - box.scrollTop - box.clientHeight < FOLLOW_SLACK_PX)
  }, [])

  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <div
        ref={logBox}
        onScroll={onScroll}
        className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto rounded-md border bg-card/92 data text-xs"
        role="log"
        aria-live="off"
      >
        {notice ?? (
          <ul className="relative min-w-0" style={{ height: totalSize }}>
            {virtualizer.getVirtualItems().map((v) => (
              <LogLine
                key={v.key}
                entry={lines[v.index]}
                index={v.index}
                start={v.start}
                measure={virtualizer.measureElement}
              />
            ))}
          </ul>
        )}
      </div>
      {!following && !notice ? (
        <Button
          size="sm"
          className="absolute right-4 bottom-3 font-sans shadow-sm"
          onClick={() => setFollowing(true)}
        >
          <ArrowDown aria-hidden />
          {t('logsPage.toEnd')}
        </Button>
      ) : null}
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

interface LogLineProps {
  entry: LogLineData
  index: number
  /** Offset from the top of the list, in px. */
  start: number
  /** Measures the row now and again when its height changes (details opened or closed). */
  measure: (el: Element | null) => void
}

/** One row. Memoized: lines are immutable and keep their identity, so only new rows render. */
const LogLine = memo(function LogLine({
  entry: e,
  index,
  start,
  measure
}: LogLineProps): React.JSX.Element {
  const { t, i18n } = useTranslation()
  return (
    <li
      ref={measure}
      data-index={index}
      className="absolute top-0 left-0 grid w-full min-w-0 grid-cols-1 gap-1 border-b border-border/60 px-3 py-1.5"
      style={{ transform: `translateY(${start}px)` }}
    >
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 sm:flex-nowrap">
        <span className="shrink-0 text-muted-foreground tabular-nums">
          {clock(e.time, i18n.language)}
        </span>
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
        <Disclosure
          className="min-w-0 pl-2 sm:pl-[8.5rem]"
          summaryClassName="font-sans text-muted-foreground"
          summary={t('logsPage.details')}
        >
          <pre className="mt-1 max-w-full min-w-0 overflow-x-auto whitespace-pre-wrap [overflow-wrap:anywhere] text-muted-foreground">
            {e.detail}
          </pre>
        </Disclosure>
      ) : null}
    </li>
  )
})
