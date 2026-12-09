import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { Batch, Job, JobMemoryMode, PreflightEstimate } from '@shared/ipc-contract'
import { MiddleTruncate } from '@renderer/components/common/middle-truncate'
import { CacheChoice } from '@renderer/components/jobs/cache-choice'
import { aiFunnelLine, costKind, costRange, type CostKind } from '@renderer/components/jobs/cost'
import { CostHeadline } from '@renderer/components/jobs/cost-headline'
import { LineFunnelInline } from '@renderer/components/jobs/line-funnel'
import { lineFunnel } from '@renderer/components/jobs/line-funnel-counts'
import { Warning } from '@renderer/components/jobs/warning'
import { Button } from '@renderer/components/ui/button'

const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? p

/**
 * What one confirmation of the whole batch costs: the total first, with its button, then each
 * file waiting for the user.
 */
export function BatchCostReview({
  batch,
  awaiting,
  estimating,
  busy,
  recalculating,
  onConfirm,
  onMemory
}: {
  batch: Batch
  /** The files under review; the ones being replaced while `recalculating`. */
  awaiting: readonly Job[]
  estimating: number
  busy: boolean
  recalculating: boolean
  onConfirm: () => void
  onMemory: (memory: JobMemoryMode) => void
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const estimates = awaiting.flatMap((j) => j.result?.preflight ?? [])
  const lines = totalLines(estimates, batch.preflight?.repeated ?? 0)
  const kind = totalKind(estimates)
  const already = lines.cached + lines.copies
  const total = batch.preflight?.cost
  const shortQuota = estimates.some((e) => e.freeQuota?.enough === false)
  const pending = estimating > 0 && !recalculating

  return (
    <section
      aria-label={t('preflight.cost')}
      className="grid grid-cols-[minmax(0,1fr)] min-w-0 gap-3"
    >
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="grid min-w-0 flex-1 gap-1">
          {recalculating ? (
            <p role="status" className="text-lg font-medium">
              {t('preflight.recalculating')}
            </p>
          ) : kind === 'zero' ? (
            <p className="text-lg font-medium">
              {already > 0 ? t('preflight.zero', { count: already }) : t('preflight.zeroEmpty')}
            </p>
          ) : (
            <>
              <CostHeadline
                label={t('preflight.cost')}
                amount={kind === 'range' && !!total}
                value={
                  kind === 'free'
                    ? t('preflight.free')
                    : kind === 'dynamic'
                      ? t('preflight.variable')
                      : total
                        ? costRange(total, t, i18n.language)
                        : '—'
                }
                hint={
                  kind === 'dynamic'
                    ? t('preflight.variableHint')
                    : kind === 'range' && batch.preflight?.approximate
                      ? t('preflight.approximate')
                      : undefined
                }
              />
              <p className="data text-sm text-muted-foreground">{aiFunnelLine(lines, t)}</p>
            </>
          )}
        </div>
        <Button
          variant="default"
          // The total of a part of the files is not the batch's cost: confirm only once all are in.
          disabled={busy || recalculating || estimating > 0}
          aria-describedby={pending ? 'batch-review-pending' : undefined}
          onClick={onConfirm}
        >
          {t(kind === 'zero' ? 'batch.detail.generateAll' : 'batch.detail.confirmAll')}
        </Button>
      </div>

      <CacheChoice
        skipped={estimates.some((e) => e.memory === 'skip')}
        available={lines.cached > 0}
        onChange={onMemory}
        // A file still being estimated would keep the old choice.
        disabled={busy || recalculating || estimating > 0}
      />
      {shortQuota ? <Warning role="alert">{t('batch.review.quota')}</Warning> : null}
      {pending ? (
        <p id="batch-review-pending" role="status" className="text-xs text-muted-foreground">
          {t('batch.review.pending', { count: estimating })}
        </p>
      ) : null}

      <ul className="grid grid-cols-[minmax(0,1fr)] min-w-0 divide-y border-t">
        {awaiting.map((j) => {
          const e = j.result?.preflight
          return (
            <li
              key={j.id}
              className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3 gap-y-0.5 py-2"
            >
              <MiddleTruncate text={baseName(j.source)} title={j.source} className="data text-xs" />
              <span className="data text-right text-sm">
                {e && !recalculating ? fileCost(e, t, i18n.language) : '—'}
              </span>
              <span className="data col-span-2 text-xs text-muted-foreground">
                {e && !recalculating ? (
                  <LineFunnelInline
                    funnel={lineFunnel(e.lines, e.cleanup)}
                    extra={[
                      ...(e.lines.chunks ? [t('preflight.parts', { count: e.lines.chunks })] : []),
                      ...(e.memory === 'skip' ? [t('preflight.cacheSkipped')] : [])
                    ]}
                  />
                ) : recalculating ? null : (
                  t('batch.review.noEstimate')
                )}
              </span>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/**
 * The lines of every file together: the ones another file of the batch already sends to the AI
 * (`repeated`, from `Batch.preflight`) move from "to the AI" to their own part, so the parts still
 * add up to the translatable lines.
 */
function totalLines(
  estimates: readonly PreflightEstimate[],
  repeated: number
): PreflightEstimate['lines'] & { batchRepeats: number } {
  const sum = (of: (l: PreflightEstimate['lines']) => number): number =>
    estimates.reduce((n, e) => n + of(e.lines), 0)
  const toTranslate = sum((l) => l.toTranslate)
  const batchRepeats = Math.min(repeated, toTranslate)
  return {
    total: sum((l) => l.total),
    cached: sum((l) => l.cached),
    copies: sum((l) => l.copies),
    toTranslate: toTranslate - batchRepeats,
    batchRepeats,
    chunks: sum((l) => l.chunks)
  }
}

/** The kind of the total: the files that send nothing do not count. */
function totalKind(estimates: readonly PreflightEstimate[]): CostKind {
  const kinds = estimates.map(costKind).filter((k) => k !== 'zero')
  if (estimates.length && !kinds.length) return 'zero'
  if (kinds.length && kinds.every((k) => k === 'free')) return 'free'
  return kinds.includes('dynamic') ? 'dynamic' : 'range'
}

function fileCost(e: PreflightEstimate, t: TFunction, lang: string): string {
  switch (costKind(e)) {
    case 'zero':
      return t(e.lines.cached > 0 ? 'batch.review.nothing' : 'batch.review.empty')
    case 'free':
      return t('preflight.free')
    case 'dynamic':
      return t('batch.review.dynamic')
    case 'range':
      return costRange(e.cost!, t, lang)
  }
}
