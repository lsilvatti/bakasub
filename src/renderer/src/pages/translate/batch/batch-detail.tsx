import { useState } from 'react'
import { MiddleTruncate } from '@renderer/components/common/middle-truncate'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Job, JobMemoryMode } from '@shared/ipc-contract'
import { StatusPill } from '@renderer/components/jobs/status-pill'
import { Button } from '@renderer/components/ui/button'
import { Progress } from '@renderer/components/ui/tabs'
import { useBatch, useBatchAction, useRemoveBatch } from '@renderer/data/batches'
import { ACTIVE_STATUSES, useJobs, useSetBatchMemory } from '@renderer/data/jobs'
import { errorMessage } from '@renderer/i18n/error-message'
import { batchTitle } from '@renderer/lib/batch-title'
import { formatUsd } from '@renderer/lib/format'
import { BatchCostReview } from './batch-cost-review'
import {
  batchCounts,
  batchFraction,
  batchPhase,
  finishedCount,
  fileFraction,
  type BatchPhase
} from './batch-progress'

const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? p
const isSucceeded = (j: Job): boolean =>
  j.status === 'completed' || j.status === 'completed-with-warnings'
const pct = (f: number): number => Math.round(f * 100)

/** After "Start": the batch screen. Its cost review and progress are driven by the jobs. */
export function BatchRun({
  id,
  onAnother,
  onAdjust,
  sectionRef
}: {
  id: string
  onAnother: () => void
  /** Back to the wizard, its choices intact. See `BatchDetail`. */
  onAdjust?: (reviewed: readonly Job[]) => void
  /** The card, focused when the wizard moves here. */
  sectionRef?: React.Ref<HTMLElement>
}): React.JSX.Element {
  const { t } = useTranslation()
  const jobs = (useJobs().data ?? []).filter((j) => j.batchId === id)
  const phase = batchPhase(jobs)
  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      aria-label={t('batch.detail.label')}
      className="mx-auto grid grid-cols-[minmax(0,1fr)] w-full max-w-3xl min-w-0 rounded-md border bg-card/92 p-5"
    >
      <BatchDetail id={id} jobs={jobs} phase={phase} onAnother={onAnother} onAdjust={onAdjust} />
    </section>
  )
}

/** The batch just created: the cost review, then the progress and each file live. */
export function BatchDetail({
  id,
  jobs,
  phase,
  onAnother,
  onAdjust
}: {
  id: string
  jobs: readonly Job[]
  phase: BatchPhase
  onAnother: () => void
  /**
   * Back to the wizard with its choices (files, titles, preset, language). Offered only while
   * nothing went to the AI: the batch and its jobs are dropped, not kept as cancelled. Receives
   * the files that were under review (their cache choice).
   */
  onAdjust?: (reviewed: readonly Job[]) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const batch = useBatch(id).data
  const action = useBatchAction()
  const remove = useRemoveBatch()
  const setMemory = useSetBatchMemory()
  // The files under review while their estimates are redone, so the review does not blink.
  const [held, setHeld] = useState<readonly Job[] | null>(null)
  // The review kept on screen while the batch is dropped on the way back to the wizard.
  const [leaving, setLeaving] = useState<readonly Job[] | null>(null)
  const fail = (err: Error): void => {
    toast.error(errorMessage(err))
  }
  const act = (a: 'confirm' | 'cancel' | 'retryFailed'): void => {
    setHeld(null)
    action.mutate({ id, action: a }, { onError: fail })
  }
  const awaiting = jobs.filter((j) => j.status === 'awaiting-confirmation')
  const changeMemory = (memory: JobMemoryMode): void => {
    setHeld(awaiting)
    setMemory.mutate(
      { ids: awaiting.map((j) => j.id), memory },
      {
        onError: (err) => {
          setHeld(null)
          fail(err)
        }
      }
    )
  }
  const holding =
    held !== null &&
    (setMemory.isPending ||
      held.some((h) => {
        const status = jobs.find((j) => j.id === h.id)?.status
        return status !== undefined && ACTIVE_STATUSES.has(status)
      }))
  if (held && !holding) setHeld(null)

  if (!batch) return <p className="text-sm text-muted-foreground">{t('batch.starting')}</p>
  const total = batch.total || jobs.length
  const c = batchCounts(jobs)
  const fraction = batchFraction(jobs)
  const finished = finishedCount(jobs)
  const underReview = leaving ?? (holding ? held : awaiting)
  const reviewing = underReview.length > 0
  const reviewIds = new Set(underReview.map((j) => j.id))
  // Each file appears once: in the cost review or in this list.
  const others = leaving ? [] : jobs.filter((j) => !reviewIds.has(j.id))
  const busy = action.isPending || remove.isPending || leaving !== null
  // Like the single file: once a file was sent to the AI (or retried), there is no going back.
  const adjustable =
    !!onAdjust &&
    (leaving !== null ||
      (reviewing &&
        batch.state === 'active' &&
        jobs.every((j) => j.attempt <= 1 && !j.progress.translation && !isSucceeded(j))))
  const adjust = (): void => {
    if (!onAdjust) return
    const reviewed = underReview
    const back = (err: Error): void => {
      setLeaving(null)
      fail(err)
    }
    setHeld(null)
    setLeaving(reviewed)
    action.mutate(
      { id, action: 'cancel' },
      {
        onSuccess: () => remove.mutate(id, { onSuccess: () => onAdjust(reviewed), onError: back }),
        onError: back
      }
    )
  }
  // Before anything is translating, a progress bar would only show the estimate going by.
  const showProgress = !reviewing || c.translating > 0 || finished > 0
  const retryFirst = c.failed > 0 && batch.state === 'finished'

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] min-w-0 gap-5">
      <header className="grid grid-cols-[minmax(0,1fr)] min-w-0 gap-2">
        <h2 className="text-base font-semibold break-all">{batchTitle(batch, t)}</h2>
        {showProgress ? (
          <>
            <p className="text-sm text-muted-foreground" aria-live="polite">
              {t(`batch.detail.phase.${awaiting.length ? 'awaiting' : phase}`)}
            </p>
            <div className="flex items-center gap-3">
              <Progress
                value={fraction}
                className="h-2 flex-1"
                aria-label={t('batch.detail.progress', { done: finished, count: total })}
              />
              <span className="data text-sm font-medium">{pct(fraction)}%</span>
            </div>
            <p className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
              <span>{t('batch.detail.progress', { done: finished, count: total })}</span>
              {(['estimating', 'awaiting', 'translating', 'failed', 'cancelled'] as const).map(
                (k) =>
                  c[k] ? (
                    <span key={k} className={k === 'failed' ? 'text-destructive' : undefined}>
                      {t(`batch.detail.count.${k}`, { count: c[k] })}
                    </span>
                  ) : null
              )}
            </p>
          </>
        ) : null}
      </header>

      {reviewing ? (
        <BatchCostReview
          batch={batch}
          awaiting={underReview}
          estimating={c.estimating}
          busy={busy}
          recalculating={holding && !leaving}
          onConfirm={() => act('confirm')}
          onMemory={changeMemory}
        />
      ) : null}

      {others.length ? (
        <section
          aria-labelledby="batch-files"
          className="grid grid-cols-[minmax(0,1fr)] min-w-0 gap-2"
        >
          <h3 id="batch-files" className="text-sm font-semibold">
            {t('batch.detail.files')}
          </h3>
          <ul className="grid grid-cols-[minmax(0,1fr)] min-w-0 divide-y border-y">
            {others.map((j) => (
              <li key={j.id} className="min-w-0">
                <FileRow job={j} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
        {adjustable ? (
          <Button variant="ghost" className="mr-auto" disabled={busy} onClick={adjust}>
            {t('preflight.adjust')}
          </Button>
        ) : null}
        {batch.state === 'active' && !leaving ? (
          <Button
            variant="ghost"
            className={adjustable ? undefined : 'mr-auto'}
            disabled={busy}
            onClick={() => act('cancel')}
          >
            {t('batch.detail.cancelAll')}
          </Button>
        ) : null}
        {c.failed > 0 && !leaving ? (
          <Button
            // Once the batch ended, retrying is the likely next step; while it runs, a side action.
            variant={retryFirst ? 'default' : 'outline'}
            disabled={busy}
            onClick={() => act('retryFailed')}
          >
            {t('batch.detail.retryFailed', { count: c.failed })}
          </Button>
        ) : null}
        <Button variant={reviewing ? 'ghost' : 'outline'} asChild>
          <Link to="/queue">{t('batch.detail.openQueue')}</Link>
        </Button>
        <Button variant={reviewing || retryFirst ? 'ghost' : 'default'} onClick={onAnother}>
          {t('batch.detail.another')}
        </Button>
      </div>
    </div>
  )
}

/** One file: name, work, and either its live step + progress or its final state. */
function FileRow({ job: j }: { job: Job }): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const status = j.status
  const running = status === 'running'
  const f = fileFraction(j)
  const failed = j.result?.failedLines?.length ?? 0
  const cost = j.result?.usage?.cost ?? j.progress.cost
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
      {/* An empty line would push the file name off the middle of its row. */}
      <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground empty:hidden">
        {j.media ? <span className="max-w-full truncate">{j.media.title}</span> : null}
        {running ? (
          <span>{j.step ? t(`jobs.step.${j.step}`) : t('jobs.status.running')}</span>
        ) : null}
        {running && j.progress.translation ? (
          <span className="data">
            {t('jobs.lines', {
              done: j.progress.translation.done,
              count: j.progress.translation.total
            })}
          </span>
        ) : null}
        {cost ? (
          <span className="data">
            {t(j.result?.usage ? 'jobs.finalCost' : 'jobs.cost', {
              value: formatUsd(cost, i18n.language)
            })}
          </span>
        ) : null}
        {failed ? (
          <span className="text-warning">{t('jobs.untranslated', { count: failed })}</span>
        ) : null}
      </span>
      {running ? <Progress value={f} className="h-1" aria-label={baseName(j.source)} /> : null}
    </Link>
  )
}
