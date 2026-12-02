import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import type { IpcInvokeContract, Job, JobMemoryMode } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/button'
import { ChoicesLine } from './choices-line'
import { costKind } from './cost'
import { PreflightReview } from './preflight-review'
import { ReviewHeader } from './review-header'

/**
 * A job waiting for the user: what it will cost, the choices that can still change, and one
 * primary action.
 */
export function JobReview({
  job,
  review,
  error,
  recalculating,
  busy,
  inspectPath,
  showQueueLink,
  onConfirm,
  onCancel,
  onAdjust,
  onMemory,
  onModel
}: {
  job: Job
  /** Absent while the estimate loads; the one being replaced while `recalculating`. */
  review?: NonNullable<IpcInvokeContract['jobs:preflight']['res']>
  /** Why the estimate could not be read. */
  error?: string
  recalculating: boolean
  /** An action on the job is in flight. */
  busy: boolean
  inspectPath?: string
  showQueueLink?: boolean
  onConfirm: () => void
  onCancel: () => void
  /** Wizard: back to it with the same choices. */
  onAdjust?: () => void
  onMemory: (memory: JobMemoryMode) => void
  onModel: (model: string) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const free = !!review && costKind(review.estimate) === 'zero'
  const changing = busy || recalculating

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-4">
      {showQueueLink ? (
        <Link
          to="/queue"
          search={{ job: job.id }}
          className="-mb-2 justify-self-end text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
        >
          {t('jobs.openQueue')}
        </Link>
      ) : null}
      <ReviewHeader job={job} />
      {review?.estimate.lineRetry ? (
        <p className="text-sm text-muted-foreground">
          {t('preflight.lineRetry', { count: review.estimate.lines.total })}
        </p>
      ) : null}

      {review ? (
        <PreflightReview
          estimate={review.estimate}
          coverage={review.coverage}
          prompt={review.prompt ?? null}
          sample={review.sample}
          inspectPath={inspectPath}
          syncRisk={job.translation?.syncRisk}
          choices={
            <ChoicesLine setup={job.translation ?? {}} onModel={onModel} disabled={changing} />
          }
          onMemory={onMemory}
          disabled={changing}
          recalculating={recalculating}
          logsJobId={job.id}
          backdropUrl={job.media?.backdropUrl}
        />
      ) : error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : (
        <p className="text-sm text-muted-foreground">{t('translate.starting')}</p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
        {onAdjust ? (
          <Button variant="ghost" className="mr-auto" disabled={busy} onClick={onAdjust}>
            {t('preflight.adjust')}
          </Button>
        ) : null}
        <Button variant="ghost" disabled={busy} onClick={onCancel}>
          {t('actions.cancel')}
        </Button>
        <Button variant="default" disabled={changing || !review} onClick={onConfirm}>
          {t(free ? 'preflight.generate' : 'jobs.confirm')}
        </Button>
      </div>
    </div>
  )
}
