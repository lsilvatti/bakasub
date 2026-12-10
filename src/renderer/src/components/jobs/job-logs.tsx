import { useMemo, useState } from 'react'
import { Download } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Job, LogLevel } from '@shared/ipc-contract'
import { Disclosure } from '@renderer/components/common/disclosure'
import { LogView } from '@renderer/components/logs/log-view'
import { Button } from '@renderer/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@renderer/components/ui/select'
import { ACTIVE_STATUSES } from '@renderer/data/jobs'
import { excerptLines, useJobLogs } from '@renderer/data/logs'
import { errorMessage } from '@renderer/i18n/error-message'
import { unwrap } from '@renderer/lib/ipc'

type Scope = 'warn' | 'all'
const LEVEL: Record<Scope, LogLevel> = { warn: 'warn', all: 'debug' }

/**
 * "Task logs" of the inspector, in the queue and in the history. Closed, nothing is read: the
 * lines load when the section opens.
 */
export function JobLogs({ job }: { job: Job }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <Disclosure summary={t('jobs.taskLogs.title')} className="text-sm text-muted-foreground">
      <JobLogsPanel job={job} />
    </Disclosure>
  )
}

function Note({
  children,
  alert
}: {
  children: React.ReactNode
  alert?: boolean
}): React.JSX.Element {
  return (
    <p role={alert ? 'alert' : undefined} className={alert ? 'p-4 text-destructive' : 'p-4'}>
      {children}
    </p>
  )
}

function JobLogsPanel({ job }: { job: Job }): React.JSX.Element {
  const { t } = useTranslation()
  const [scope, setScope] = useState<Scope>('warn')
  const [exporting, setExporting] = useState(false)
  const { entries, complete, loading, error } = useJobLogs(
    job.id,
    LEVEL[scope],
    ACTIVE_STATUSES.has(job.status)
  )
  const excerpt = job.result?.logExcerpt
  const saved = useMemo(() => (excerpt ? excerptLines(excerpt) : []), [excerpt])
  // The rotation dropped the start of this job's lines: only the saved summary is left to show.
  const discarded = complete === false

  const fail = (err: unknown): void => void toast.error(errorMessage(err))
  const exportLogs = (): void => {
    setExporting(true)
    void unwrap(window.api.logs.export({ jobId: job.id }))
      .then((r) => r.path && toast.success(t('logsPage.exported')), fail)
      .finally(() => setExporting(false))
  }

  let notice: React.ReactNode = null
  let lines = entries
  if (loading) notice = <Note>{t('logsPage.loading')}</Note>
  else if (error)
    notice = (
      <Note alert>
        {t('logsPage.loadFailed')} {errorMessage(error)}
      </Note>
    )
  else if (discarded) lines = saved
  else if (entries.length === 0)
    notice = (
      <Note>{t(scope === 'warn' ? 'jobs.taskLogs.emptyWarn' : 'jobs.taskLogs.emptyAll')}</Note>
    )

  return (
    <div className="mt-3 grid gap-3">
      <div className="flex flex-wrap items-center gap-2">
        {discarded ? null : (
          <Select value={scope} onValueChange={(v) => setScope(v as Scope)}>
            <SelectTrigger className="h-8 w-full sm:w-52" aria-label={t('jobs.taskLogs.level')}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="warn">{t('jobs.taskLogs.levels.warn')}</SelectItem>
              <SelectItem value="all">{t('jobs.taskLogs.levels.all')}</SelectItem>
            </SelectContent>
          </Select>
        )}
        <Button
          variant="outline"
          size="sm"
          className="ml-auto"
          disabled={exporting}
          onClick={exportLogs}
        >
          <Download aria-hidden />
          {t('jobs.taskLogs.export')}
        </Button>
      </div>
      {discarded && !loading && !error ? (
        <p>
          {t('jobs.taskLogs.discarded')}{' '}
          {excerpt && saved.length > 0
            ? t(excerpt.truncated ? 'jobs.taskLogs.keptTruncated' : 'jobs.taskLogs.kept')
            : t('jobs.taskLogs.none')}
        </p>
      ) : null}
      {discarded && saved.length === 0 && !loading && !error ? null : (
        <LogView lines={lines} notice={notice} className="h-64 flex-none" />
      )}
    </div>
  )
}
