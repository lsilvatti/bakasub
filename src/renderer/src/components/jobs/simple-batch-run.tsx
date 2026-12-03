import { MiddleTruncate } from '@renderer/components/common/middle-truncate'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Job } from '@shared/ipc-contract'
import { StatusPill } from '@renderer/components/jobs/status-pill'
import { Button } from '@renderer/components/ui/button'
import { Progress } from '@renderer/components/ui/tabs'
import { useBatch, useBatchAction } from '@renderer/data/batches'
import { useJobs } from '@renderer/data/jobs'
import { errorMessage } from '@renderer/i18n/error-message'
import { batchTitle } from '@renderer/lib/batch-title'
import { IpcCallError } from '@renderer/lib/ipc'
import {
  batchFraction,
  batchPhase,
  finishedCount,
  fileFraction
} from '@renderer/pages/translate/batch/batch-progress'
import { jobCounts } from './simple-batch-counts'
import { FileName } from '@renderer/components/common/file-name'
import { displayStatus } from '@renderer/lib/job-status'

const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? p
const pct = (f: number): number => Math.round(f * 100)

/**
 * The batch just created: overall progress, counts per state, each file live (with the reason
 * when a job failed). No cost step. Shared by the Extract and Mux batches; `ns` picks the
 * i18n namespace (`extractBatch` | `muxBatch`).
 */
export function SimpleBatchRun({
  id,
  ns,
  onAnother
}: {
  id: string
  ns: 'extractBatch' | 'muxBatch'
  onAnother: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const jobs = (useJobs().data ?? []).filter((j) => j.batchId === id)
  const batch = useBatch(id).data
  const action = useBatchAction()
  if (!batch) return <p className="text-sm text-muted-foreground">{t(`${ns}.starting`)}</p>

  const total = batch.total || jobs.length
  const finished = finishedCount(jobs)
  const phase = batchPhase(jobs)
  const fraction = batchFraction(jobs)
  const c = jobCounts(jobs)
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] min-w-0 gap-5">
      <header className="grid grid-cols-[minmax(0,1fr)] min-w-0 gap-2">
        <h2 className="text-base font-semibold">
          <FileName text={batchTitle(batch, t)} />
        </h2>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {phase === 'cancelled'
            ? t('batch.detail.phase.cancelled')
            : t(phase === 'done' ? `${ns}.run.done` : `${ns}.run.running`)}
        </p>
        <div className="flex items-center gap-3">
          <Progress
            value={fraction}
            className="h-2 flex-1"
            aria-label={t(`${ns}.run.progress`, { done: finished, count: total })}
          />
          <span className="data text-sm font-medium">{pct(fraction)}%</span>
        </div>
        <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span className="data">{t(`${ns}.run.progress`, { done: finished, count: total })}</span>
          {(['queued', 'running', 'done', 'failed', 'cancelled'] as const).map((k) =>
            c[k] ? (
              <span key={k} className={k === 'failed' ? 'text-destructive' : undefined}>
                {t(`${ns}.run.count.${k}`, { count: c[k] })}
              </span>
            ) : null
          )}
        </p>
      </header>

      <section aria-labelledby="eb-run-files" className="grid grid-cols-[minmax(0,1fr)] gap-2">
        <h3 id="eb-run-files" className="text-sm font-semibold">
          {t('batch.detail.files')}
        </h3>
        <ul className="grid grid-cols-[minmax(0,1fr)] min-w-0 divide-y border-y">
          {jobs.map((j) => (
            <li key={j.id} className="min-w-0">
              <FileRow job={j} />
            </li>
          ))}
        </ul>
      </section>

      <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
        {batch.state === 'active' ? (
          <Button
            variant="ghost"
            className="mr-auto"
            disabled={action.isPending}
            onClick={() =>
              action.mutate(
                { id, action: 'cancel' },
                { onError: (err) => toast.error(errorMessage(err)) }
              )
            }
          >
            {t('batch.detail.cancelAll')}
          </Button>
        ) : null}
        <Button asChild>
          <Link to="/queue">{t('batch.detail.openQueue')}</Link>
        </Button>
        <Button variant="default" onClick={onAnother}>
          {t(`${ns}.run.another`)}
        </Button>
      </div>
    </div>
  )
}

function FileRow({ job: j }: { job: Job }): React.JSX.Element {
  const { t } = useTranslation()
  const status = displayStatus(j)
  const running = status === 'running'
  const f = fileFraction(j)
  return (
    <Link
      to="/queue"
      search={{ job: j.id }}
      className="grid grid-cols-[minmax(0,1fr)] min-w-0 gap-1.5 px-3 py-2.5 text-sm hover:bg-accent/60"
    >
      <span className="flex min-w-0 items-center gap-2">
        <MiddleTruncate
          text={baseName(j.source)}
          title={j.source}
          className="data flex-1 text-xs"
        />
        {running ? (
          f === undefined ? null : (
            <span className="shrink-0 text-xs data text-primary">{pct(f)}%</span>
          )
        ) : (
          <StatusPill status={status} />
        )}
      </span>
      {running ? (
        <span className="text-xs text-muted-foreground">
          {j.step ? t(`jobs.step.${j.step}`) : t('jobs.status.running')}
        </span>
      ) : null}
      {running ? <Progress value={f} className="h-1" aria-label={baseName(j.source)} /> : null}
      {j.error ? (
        <span className="text-xs break-words text-destructive">
          {errorMessage(new IpcCallError(j.error.code, j.error.message))}
        </span>
      ) : null}
    </Link>
  )
}
