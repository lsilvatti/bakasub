import { memo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Job } from '@shared/ipc-contract'
import { MiddleTruncate } from '@renderer/components/common/middle-truncate'
import { WaitLabel } from '@renderer/components/common/wait-label'
import { StatusPill } from '@renderer/components/jobs/status-pill'
import { Button } from '@renderer/components/ui/button'
import { Progress } from '@renderer/components/ui/tabs'
import { episodeCode } from '@renderer/lib/episode'
import { baseName, formatInt, formatUsd } from '@renderer/lib/format'
import { cn } from '@renderer/lib/utils'
import { useNow } from './use-now'
import {
  costOf,
  type QueueMode,
  elapsedMs,
  formatElapsed,
  fractionOf,
  linesOf,
  UNKNOWN
} from './queue-cells'

function TimeCell({ job, mode }: { job: Job; mode: QueueMode }): React.JSX.Element {
  const { i18n } = useTranslation()
  const now = useNow(mode === 'queue' && job.status === 'running')
  const ms = elapsedMs(job, now)
  const duration = ms === null ? UNKNOWN : formatElapsed(ms)
  if (mode === 'queue') return <>{duration}</>
  // History: when it ended (else when it was created) over how long it took.
  const when = createdLabel(job.finishedAt ?? job.createdAt, i18n.language)
  return (
    <span className="grid">
      <span>{when || UNKNOWN}</span>
      <span className="text-muted-foreground">{duration}</span>
    </span>
  )
}

/** Short date and time of creation: tells apart two jobs of the same episode. */
function createdLabel(iso: string, lang: string): string {
  const d = new Date(iso)
  return Number.isNaN(d.getTime())
    ? ''
    : new Intl.DateTimeFormat(lang, { dateStyle: 'short', timeStyle: 'short' }).format(d)
}

const DONE = new Set<Job['status']>(['completed', 'completed-with-warnings'])

/** Attribute the table's arrow-key navigation looks for. */
export const ROW_BUTTON = 'data-queue-row'

/**
 * One job as a table row. Memoised on the job object: a progress event replaces only the job it
 * belongs to, so the other rows do not render again.
 */
export const JobRow = memo(function JobRow({
  job,
  selected,
  onSelect,
  enter = false,
  nested = false,
  compact = false,
  mode = 'queue'
}: {
  /** `history`: a finished job for audit: no live progress, no "See cost", date over duration. */
  mode?: QueueMode
  job: Job
  selected: boolean
  onSelect: (id: string) => void
  /** A file of an opened batch: indented under the batch row. */
  nested?: boolean
  /** The list sits beside the open detail: no "See cost" (the row opens it), less indent. */
  compact?: boolean
  /** Created while the queue is open: the row fades in once (read at mount only). */
  enter?: boolean
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const [entering] = useState(enter)
  // A job that ends well while on screen gets one highlight that fades out (never repeated).
  const history = mode === 'history'
  const [shownStatus, setShownStatus] = useState(job.status)
  const [justDone, setJustDone] = useState(false)
  if (job.status !== shownStatus) {
    setShownStatus(job.status)
    setJustDone(!history && shownStatus === 'running' && DONE.has(job.status))
  }
  const lang = i18n.language
  const lines = linesOf(job)
  const cost = costOf(job)
  const status = job.status
  const running = !history && status === 'running'
  const fraction = running ? fractionOf(job) : undefined
  const media = job.media
  const headline = media
    ? `${media.title}${media.episode ? ` · ${episodeCode(media.episode.season, media.episode.episode)}` : ''}`
    : t(`jobs.kind.${job.kind}`)

  return (
    <tr
      aria-selected={selected}
      onClick={() => onSelect(job.id)}
      className={cn(
        'h-12 cursor-pointer border-b align-middle',
        selected ? 'bg-primary-soft/50' : 'hover:bg-accent/60',
        entering && 'animate-row-in',
        justDone && 'animate-row-done'
      )}
    >
      <td
        className={cn(
          'min-w-0 overflow-hidden py-1 pr-3',
          nested ? (compact ? 'pl-5 @sm:pl-7' : 'pl-5 @sm:pl-9') : 'pl-3'
        )}
      >
        <button
          type="button"
          {...{ [ROW_BUTTON]: '' }}
          title={job.source}
          aria-current={selected ? 'true' : undefined}
          onClick={(e) => {
            e.stopPropagation()
            onSelect(job.id)
          }}
          className="grid w-full min-w-0 rounded-md text-left"
        >
          <span
            className={cn(
              'min-w-0 truncate text-xs',
              media ? 'text-violet' : 'text-muted-foreground'
            )}
          >
            {headline}
          </span>
          {media ? (
            <span className="data min-w-0 truncate text-[11px] text-muted-foreground">
              {[job.translation?.targetLang, createdLabel(job.createdAt, lang)]
                .filter(Boolean)
                .join(' · ')}
            </span>
          ) : (
            <MiddleTruncate
              text={baseName(job.source)}
              title={job.source}
              className="data text-[11px] text-muted-foreground"
            />
          )}
        </button>
      </td>
      <td className="overflow-hidden px-2 py-1">
        <div className="grid min-w-0 gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
            <StatusPill status={status} />
            {running && job.progress.waiting ? (
              <WaitLabel waiting={job.progress.waiting} className="w-full @lg:w-auto @lg:flex-1" />
            ) : null}
            {!history && job.status === 'awaiting-confirmation' && !compact ? (
              <Button
                size="sm"
                className="hidden h-6 px-2 sm:h-6 @lg:inline-flex"
                onClick={(e) => {
                  e.stopPropagation()
                  onSelect(job.id)
                }}
              >
                {t('queue.viewCost')}
              </Button>
            ) : null}
          </div>
          {running ? <Progress className="h-1" value={fraction} /> : null}
        </div>
      </td>
      <td className="data hidden px-2 py-1 text-right text-xs @2xl:table-cell">
        {lines.total === undefined ? (
          UNKNOWN
        ) : lines.done === undefined ? (
          formatInt(lines.total, lang)
        ) : (
          <>
            <span>{formatInt(lines.done, lang)}</span>
            <span className="text-muted-foreground">/{formatInt(lines.total, lang)}</span>
          </>
        )}
      </td>
      <td className="data hidden px-2 py-1 text-right text-xs @md:table-cell">
        {cost === undefined ? UNKNOWN : `US$ ${formatUsd(cost, lang)}`}
      </td>
      <td className="data hidden px-3 py-1 text-right text-xs @2xl:table-cell">
        <TimeCell job={job} mode={mode} />
      </td>
    </tr>
  )
})
