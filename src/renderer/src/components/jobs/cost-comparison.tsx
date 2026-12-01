import { useTranslation } from 'react-i18next'
import type { JobResult, JobStatus, PreflightEstimate } from '@shared/ipc-contract'
import { formatUsd } from '@renderer/lib/format'
import { cn } from '@renderer/lib/utils'
import { costVerdict } from './cost-verdict'

/**
 * Result screen, one line: what the job cost next to the estimated range. Only a cost outside
 * the range is highlighted, with how far. Both values come from `job.result` (persisted).
 */
export function CostComparison({
  estimate: e,
  usage,
  status
}: {
  estimate: PreflightEstimate
  usage: JobResult['usage']
  status: JobStatus
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const v = costVerdict(e, usage, status)
  const money = (n: number): string => formatUsd(n, i18n.language)
  const pct = (n: number): string =>
    new Intl.NumberFormat(i18n.language, {
      maximumFractionDigits: Math.abs(n) < 10 ? 1 : 0
    }).format(Math.abs(n))

  if (v.kind === 'free')
    return <p className="text-sm text-muted-foreground">{t('jobs.costCompare.free')}</p>
  if (!usage || usage.requests === 0)
    return <p className="text-sm text-muted-foreground">{t('jobs.costCompare.nothingSent')}</p>

  const actual = usage.costIncomplete
    ? t('jobs.costCompare.actualPartial', { value: money(usage.cost) })
    : `US$ ${money(usage.cost)}`
  const outside = v.kind === 'above' || v.kind === 'below'
  const line =
    v.kind === 'unfinished'
      ? t('jobs.costCompare.lineSoFar', { actual })
      : e.cost && v.kind !== 'unavailable'
        ? t('jobs.costCompare.lineEstimated', {
            actual,
            range: `${money(e.cost.low)}–${money(e.cost.high)}`
          })
        : t('jobs.costCompare.line', { actual })
  const deviation =
    v.kind === 'above' || v.kind === 'below'
      ? v.deviation === null
        ? t(v.kind === 'above' ? 'jobs.costCompare.aboveNoPct' : 'jobs.costCompare.belowNoPct')
        : t(v.kind === 'above' ? 'jobs.costCompare.above' : 'jobs.costCompare.below', {
            pct: pct(v.deviation)
          })
      : null

  return (
    <div className="grid gap-1">
      <p
        className={cn(
          'data text-sm text-muted-foreground',
          v.kind === 'above' && 'font-medium text-warning',
          v.kind === 'below' && 'font-medium text-success'
        )}
      >
        {line}
        {deviation ? ` · ${deviation}` : ''}
      </p>
      {v.kind === 'partial' ? (
        <p role="alert" className="text-xs text-warning">
          {t('jobs.costCompare.partial')}
        </p>
      ) : null}
      {e.approximate && outside ? (
        <p className="text-xs text-muted-foreground">{t('jobs.costCompare.approximate')}</p>
      ) : null}
    </div>
  )
}
