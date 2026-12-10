import { useDeferredValue, useMemo, useState } from 'react'
import { useNavigate, useSearch } from '@tanstack/react-router'
import { Download, FolderOpen, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { LogLevel } from '@shared/ipc-contract'
import { LogView } from '@renderer/components/logs/log-view'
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
import { LOG_LEVELS, matchesLog, useLiveLogs } from '@renderer/data/logs'
import { errorMessage } from '@renderer/i18n/error-message'
import { unwrap } from '@renderer/lib/ipc'
import { isWebApp } from '@renderer/lib/runtime'

const ALL = '*'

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
