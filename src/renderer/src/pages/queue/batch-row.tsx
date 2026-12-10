import { Link } from '@tanstack/react-router'
import { ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { Batch, Job } from '@shared/ipc-contract'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { Progress } from '@renderer/components/ui/tabs'
import { batchTitle } from '@renderer/lib/batch-title'
import { formatInt, formatUsd } from '@renderer/lib/format'
import { cn } from '@renderer/lib/utils'
import {
  batchCounts,
  batchFraction,
  finishedCount
} from '@renderer/pages/translate/batch/batch-progress'
import { ROW_BUTTON } from './row-focus'
import { useNow } from './use-now'
import { batchElapsedMs, costOf, formatElapsed, linesOf, UNKNOWN } from './queue-cells'

/** Batches whose cost review lives on Translate (`/translate?batch=`). */
const REVIEWED_ON_TRANSLATE = new Set(['pipeline', 'translate'])

/** Sum of a value known for every job; `undefined` as soon as one is unknown. */
function sumKnown(jobs: readonly Job[], of: (j: Job) => number | undefined): number | undefined {
  let n = 0
  for (const j of jobs) {
    const v = of(j)
    if (v === undefined) return undefined
    n += v
  }
  return n
}

function BatchTime({ jobs }: { jobs: readonly Job[] }): React.JSX.Element {
  const now = useNow(jobs.some((j) => j.status === 'running'))
  const ms = batchElapsedMs(jobs, now)
  return <>{ms === null ? UNKNOWN : formatElapsed(ms)}</>
}

/**
 * One batch as a single queue row: its name, where it stands and its totals. Opening it lists its
 * files below, one row each. "View cost" leads to the batch's cost review, where all are confirmed.
 */
export function BatchRow({
  id,
  batch,
  jobs,
  expanded,
  onToggle
}: {
  id: string
  batch: Batch | undefined
  /** Every job of the batch (the totals do not follow the queue filter). */
  jobs: readonly Job[]
  expanded: boolean
  onToggle: (id: string) => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const lang = i18n.language
  const c = batchCounts(jobs)
  const done = finishedCount(jobs)
  const total = jobs.length
  const active = c.estimating + c.awaiting + c.translating > 0
  const kind = batch?.kind ?? jobs[0]?.kind
  const reviewable = c.awaiting > 0 && kind !== undefined && REVIEWED_ON_TRANSLATE.has(kind)
  const lines = sumKnown(jobs, (j) => linesOf(j).total)
  // Cost so far: the jobs that reported one (a job not started has nothing billed yet).
  const costs = jobs.map(costOf).filter((x): x is number => x !== undefined)
  const cost = costs.length ? costs.reduce((a, b) => a + b, 0) : undefined
  const name = batch ? batchTitle(batch, t) : t('jobs.batch')

  return (
    <tr
      onClick={() => onToggle(id)}
      className="h-12 cursor-pointer border-b bg-secondary/30 align-middle hover:bg-accent/60"
    >
      <td className="min-w-0 overflow-hidden px-3 py-1">
        <button
          type="button"
          {...{ [ROW_BUTTON]: '' }}
          aria-expanded={expanded}
          onClick={(e) => {
            e.stopPropagation()
            onToggle(id)
          }}
          className="flex w-full min-w-0 items-center gap-1.5 rounded-md text-left"
        >
          <ChevronRight
            aria-hidden
            className={cn(
              'size-4 shrink-0 text-muted-foreground transition-transform duration-180',
              expanded && 'rotate-90'
            )}
          />
          <span className="grid min-w-0">
            <span className="min-w-0 truncate text-xs font-medium">{name}</span>
            <span className="min-w-0 truncate text-[11px] text-muted-foreground">
              {t('jobs.batch')} · {t('batch.works.files', { count: total })}
            </span>
          </span>
        </button>
      </td>
      <td className="overflow-hidden px-2 py-1">
        <div className="grid min-w-0 gap-1">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            {c.awaiting > 0 ? (
              <Badge tone="warning" className="max-w-full shrink-0 truncate">
                {t('queue.batchAwaiting', { count: c.awaiting })}
              </Badge>
            ) : (
              <span className="min-w-0 truncate">
                {t('batch.detail.progress', { done, count: total })}
              </span>
            )}
            {reviewable ? (
              <Button size="sm" className="h-8 shrink-0 px-2 sm:h-6" asChild>
                <Link to="/translate" search={{ batch: id }} onClick={(e) => e.stopPropagation()}>
                  {t('queue.viewCost')}
                </Link>
              </Button>
            ) : null}
          </div>
          {active && c.awaiting === 0 ? (
            <Progress className="h-1" value={batchFraction(jobs)} />
          ) : null}
        </div>
      </td>
      <td className="data hidden px-2 py-1 text-right text-xs @2xl:table-cell">
        {lines === undefined ? UNKNOWN : formatInt(lines, lang)}
      </td>
      <td className="data hidden px-2 py-1 text-right text-xs @md:table-cell">
        {cost === undefined ? UNKNOWN : `US$ ${formatUsd(cost, lang)}`}
      </td>
      <td className="data hidden px-3 py-1 text-right text-xs @2xl:table-cell">
        <BatchTime jobs={jobs} />
      </td>
    </tr>
  )
}
