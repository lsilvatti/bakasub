import { useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Job, JobMemoryMode } from '@shared/ipc-contract'
import { Disclosure } from '@renderer/components/common/disclosure'
import { Button } from '@renderer/components/ui/button'
import { HelpTip } from '@renderer/components/ui/help-tip'
import { Tooltip } from '@renderer/components/ui/popover'
import {
  ACTIVE_STATUSES,
  isTerminal,
  RETRYABLE_STATUSES,
  retryReturnsToReview,
  useJob,
  useJobAction,
  usePreflight,
  useRemoveJob,
  useRetranslate,
  useRetryLines,
  useRevealJob,
  useSetJobMemory,
  useSetJobModel,
  type JobAction
} from '@renderer/data/jobs'
import { errorMessage } from '@renderer/i18n/error-message'
import { JobHeader } from './job-header'
import { JobLogs } from './job-logs'
import { JobProgress } from './job-progress'
import { JobResult } from './job-result'
import { JobSetup } from './job-setup'
import { JobReview } from './job-review'
import { MemoryOption } from './memory-option'
import { PromptSummary } from './prompt-summary'
import { PhaseFrame } from '@renderer/components/common/phase-frame'
import { isWebApp } from '@renderer/lib/runtime'

export type JobDetailMode = 'queue' | 'history'

/** The "do it again" label of the wizard that created the job. */
const ANOTHER_LABEL = {
  extract: 'extractPage.another',
  mux: 'muxPage.another',
  translate: 'translate.another',
  pipeline: 'translate.another'
} as const satisfies Record<Job['kind'], string>

/**
 * One job, whatever its state: cost review (`JobReview`), live progress, or the result.
 * Used by the wizard (after creating) and by the queue inspector.
 */
export function JobDetail({
  id,
  onAnother,
  onRemoved,
  onAdjust,
  showQueueLink = false,
  inspectPath,
  onRetranslated,
  mode = 'queue',
  onDelete,
  deleting = false
}: {
  id: string
  /**
   * `history`: read-only inspector of a finished job. No confirm, cancel, retry or cache actions;
   * only what helps audit it (folder, details, prompt, kept lines) and the injected delete.
   */
  mode?: JobDetailMode
  /** History: "Delete from history". The screen confirms and calls IPC; this component does not. */
  onDelete?: (job: Job) => void
  deleting?: boolean
  /** Wizard: "Translate/Extract/Mux another…" once the job is over (label follows `job.kind`). */
  onAnother?: () => void
  onRemoved?: () => void
  /** Wizard: the user left the cost review to change the choices; the job no longer exists. */
  onAdjust?: (job: Job) => void
  showQueueLink?: boolean
  /** Wizard: the subtitle file behind the job, for the encoding and parser check. */
  inspectPath?: string
  /** "Translate again without the cache" made a new job: show it instead of this one. */
  onRetranslated?: (job: Job) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const query = useJob(id)
  const job = query.data
  const history = mode === 'history'
  const waiting = !history && job?.status === 'awaiting-confirmation'
  const translates = job?.kind === 'translate' || job?.kind === 'pipeline'
  const active = !history && !!job && ACTIVE_STATUSES.has(job.status)
  // During review and after completion: shows what will be (or was) sent in the system prompt.
  const preflight = usePreflight(id, waiting || (translates && !active))
  const action = useJobAction()
  const remove = useRemoveJob()
  const setMemory = useSetJobMemory()
  const setModel = useSetJobModel()
  const retryLines = useRetryLines()
  const retranslate = useRetranslate()
  // The review on screen while a change replaces its job or its estimate, so it does not blink.
  const [held, setHeld] = useState<{ review: typeof preflight.data; leaving: boolean } | null>(null)
  const [retryChoice, setRetryMemory] = useState<JobMemoryMode | null>(null)
  const act = (a: JobAction, memory?: JobMemoryMode): void =>
    action.mutate(
      { id, action: a, memory },
      {
        onSuccess: () => {
          if (a === 'retry') setRetryMemory(null)
        },
        onError: (err) => toast.error(errorMessage(err))
      }
    )
  const fail = (err: Error): void => {
    setHeld(null)
    toast.error(errorMessage(err))
  }
  const holdReview = (leaving = false): void => setHeld({ review: preflight.data, leaving })
  const changeMemory = (memory: JobMemoryMode): void => {
    holdReview()
    setMemory.mutate({ id, memory }, { onError: fail })
  }
  const changeModel = (model: string): void => {
    holdReview()
    setModel.mutate({ id, model }, { onError: fail })
  }
  const holding =
    held !== null &&
    (held.leaving ||
      setMemory.isPending ||
      setModel.isPending ||
      active ||
      (waiting && !preflight.data))
  if (held && !holding) setHeld(null)

  if (!job && query.isError) {
    const leave = onRemoved ?? onAnother
    return (
      <PhaseFrame phase="error">
        <div className="grid gap-3" role="alert">
          <p className="text-sm text-muted-foreground">{errorMessage(query.error)}</p>
          {leave ? (
            <div>
              <Button variant="outline" onClick={leave}>
                {t('actions.back')}
              </Button>
            </div>
          ) : null}
        </div>
      </PhaseFrame>
    )
  }
  // Every return is a `PhaseFrame`, so the same box eases between the phases of the job.
  if (!job)
    return (
      <PhaseFrame phase="loading">
        <p className="text-sm text-muted-foreground">{t('translate.starting')}</p>
      </PhaseFrame>
    )
  const busy = action.isPending || remove.isPending || retryLines.isPending || retranslate.isPending
  // Retry: starts from the job's original choice; the user may switch it before retrying.
  const retryable =
    !history && translates && RETRYABLE_STATUSES.has(job.status) && !retryReturnsToReview(job)
  const retryMemory = retryChoice ?? job.memory ?? 'use'

  if (waiting || holding) {
    const adjust = onAdjust
    return (
      <PhaseFrame phase="review">
        <JobReview
          job={job}
          review={(holding ? held.review : preflight.data) ?? undefined}
          error={preflight.isError ? errorMessage(preflight.error) : undefined}
          recalculating={holding && !held.leaving}
          busy={busy || !!held?.leaving}
          inspectPath={inspectPath}
          showQueueLink={showQueueLink}
          onConfirm={() => act('confirm')}
          onCancel={() => {
            setHeld(null)
            act('cancel')
          }}
          onAdjust={
            // A retry of some lines has nothing to adjust: leaving would drop a finished job.
            adjust && !(held?.review ?? preflight.data)?.estimate.lineRetry
              ? () => {
                  // Nothing was sent to the AI: the job is dropped, not kept as cancelled.
                  holdReview(true)
                  action.mutate(
                    { id, action: 'cancel' },
                    {
                      onSuccess: () =>
                        remove.mutate(id, { onSuccess: () => adjust(job), onError: fail }),
                      onError: fail
                    }
                  )
                }
              : undefined
          }
          onMemory={changeMemory}
          onModel={changeModel}
        />
      </PhaseFrame>
    )
  }

  return (
    <PhaseFrame phase={active ? 'progress' : 'result'} className="grid gap-4">
      <JobHeader job={job} />

      {active ? (
        <JobProgress job={job} />
      ) : (
        <JobResult
          job={job}
          retryingLines={busy}
          onRetryLines={
            translates && !history
              ? () =>
                  retryLines.mutate({ id }, { onError: (err) => toast.error(errorMessage(err)) })
              : undefined
          }
          onRetranslate={
            translates && !history
              ? () =>
                  retranslate.mutate(id, {
                    onSuccess: (next) => onRetranslated?.(next),
                    onError: (err) => toast.error(errorMessage(err))
                  })
              : undefined
          }
          retranslating={busy}
        />
      )}

      {translates ? (
        <Disclosure summary={t('jobs.details')} className="text-sm text-muted-foreground">
          <div className="mt-3 grid gap-4">
            <JobSetup setup={job.translation ?? {}} />
            {!active && preflight.data ? (
              <PromptSummary prompt={preflight.data.prompt ?? null} />
            ) : null}
          </div>
        </Disclosure>
      ) : null}

      <JobLogs job={job} />

      {retryable ? (
        <MemoryOption value={retryMemory} onChange={setRetryMemory} disabled={busy} />
      ) : null}

      <JobActions
        job={job}
        busy={busy}
        // Untouched = omitted: the Main keeps the job's original choice.
        onAct={(a) => act(a, a === 'retry' ? (retryChoice ?? undefined) : undefined)}
        onRemove={() =>
          remove.mutate(id, {
            onSuccess: onRemoved,
            onError: (err) => toast.error(errorMessage(err))
          })
        }
        onAnother={onAnother}
        showQueueLink={showQueueLink}
        mode={mode}
        onDelete={onDelete ? () => onDelete(job) : undefined}
        deleting={deleting}
      />
    </PhaseFrame>
  )
}

function JobActions({
  job,
  busy,
  onAct,
  onRemove,
  onAnother,
  showQueueLink,
  mode,
  onDelete,
  deleting
}: {
  mode: JobDetailMode
  onDelete?: () => void
  deleting: boolean
  job: Job
  busy: boolean
  onAct: (a: JobAction) => void
  onRemove: () => void
  onAnother?: () => void
  showQueueLink: boolean
}): React.JSX.Element {
  const { t } = useTranslation()
  const history = mode === 'history'
  const active = !history && ACTIVE_STATUSES.has(job.status)
  const reveal = useRevealJob()
  const showFolder = (): void =>
    reveal.mutate(job.id, {
      onSuccess: ({ missing }) => {
        if (missing.length)
          toast.error(t('jobs.revealMissing', { count: missing.length, paths: missing.join(', ') }))
      },
      onError: (err) => toast.error(errorMessage(err))
    })
  return (
    <div className="flex flex-wrap items-center justify-end gap-2 border-t pt-4">
      <Button variant="ghost" asChild className={showQueueLink ? '' : 'mr-auto'}>
        <Link to="/logs" search={{ job: job.id }}>
          {t('jobs.logs')}
        </Link>
      </Button>
      {showQueueLink ? (
        <Button variant="ghost" asChild className="mr-auto">
          <Link to="/queue" search={{ job: job.id }}>
            {t('jobs.openQueue')}
          </Link>
        </Button>
      ) : null}
      {active ? (
        <span className="inline-flex items-center gap-1">
          <Tooltip content={t('jobs.cancelHint')}>
            <Button variant="ghost" disabled={busy} onClick={() => onAct('cancel')}>
              {t('jobs.cancel')}
            </Button>
          </Tooltip>
          <HelpTip className="[@media(min-width:640px)_and_(hover:hover)]:hidden">
            {t('jobs.cancelHint')}
          </HelpTip>
        </span>
      ) : null}
      {isTerminal(job.status) && job.result?.outputs.length && !isWebApp() ? (
        <Button variant="outline" disabled={reveal.isPending} onClick={showFolder}>
          {t('jobs.reveal')}
        </Button>
      ) : null}
      {!history && isTerminal(job.status) && !onAnother ? (
        <span className="inline-flex items-center gap-1">
          <Tooltip content={t('jobs.removeHint')}>
            <Button variant="ghost" disabled={busy} onClick={onRemove}>
              {t('jobs.remove')}
            </Button>
          </Tooltip>
          <HelpTip className="[@media(min-width:640px)_and_(hover:hover)]:hidden">
            {t('jobs.removeHint')}
          </HelpTip>
        </span>
      ) : null}
      {history && onDelete ? (
        <Button variant="outline" disabled={deleting} onClick={onDelete}>
          {t('jobs.deleteFromHistory')}
        </Button>
      ) : null}
      {!history && RETRYABLE_STATUSES.has(job.status) ? (
        <Button disabled={busy} onClick={() => onAct('retry')}>
          {t('jobs.retry')}
        </Button>
      ) : null}
      {onAnother && isTerminal(job.status) ? (
        <Button variant="default" onClick={onAnother}>
          {t(ANOTHER_LABEL[job.kind])}
        </Button>
      ) : null}
    </div>
  )
}
