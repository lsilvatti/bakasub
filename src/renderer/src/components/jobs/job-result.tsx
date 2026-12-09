import { AlertTriangle, CheckCircle2, FileCheck2, XCircle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { FailedLine, Job, JobWarning } from '@shared/ipc-contract'
import { Disclosure } from '@renderer/components/common/disclosure'
import { Button } from '@renderer/components/ui/button'
import { formatTimecode, formatUsd } from '@renderer/lib/format'
import { jobWarningText } from '@renderer/lib/job-warnings'
import { CostComparison } from './cost-comparison'
import { JobError } from './job-error'
import { LineFunnelInline } from './line-funnel'
import { resultFunnel } from './line-funnel-counts'
import { TermConsistency } from './term-consistency'
import { FileName } from '@renderer/components/common/file-name'

/**
 * Terminal state: outputs, cost (against the preflight estimate when there was one), untranslated
 * lines and warnings, or the error.
 */
export function JobResult({
  job,
  onRetryLines,
  retryingLines = false,
  onRetranslate,
  retranslating = false
}: {
  job: Job
  /** Sends only the lines that stayed in the original language back to the AI. */
  onRetryLines?: () => void
  retryingLines?: boolean
  /**
   * Wizard: translates the file again ignoring the cache. Offered when cached lines were reused,
   * since only the result shows whether they were good, and a fully cached job skips the review
   * that holds the cache choice.
   */
  onRetranslate?: () => void
  retranslating?: boolean
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const r = job.result
  const funnel = r ? resultFunnel(r) : null
  // What the output lost stays in sight; the other warnings stay folded.
  const losses = r?.warnings.filter(isFormattingLoss) ?? []
  const warnings = r?.warnings.filter((w) => !isFormattingLoss(w)) ?? []
  const failed =
    job.status === 'failed' || job.status === 'cancelled' || job.status === 'interrupted'
  const reusedCache =
    !failed && job.memory !== 'skip' && (r?.cache?.hits ?? 0) > 0 && !r?.cache?.skipped
  const Icon = failed
    ? XCircle
    : job.status === 'completed-with-warnings'
      ? AlertTriangle
      : CheckCircle2
  const tone = failed
    ? 'text-destructive'
    : job.status === 'completed-with-warnings'
      ? 'text-warning'
      : 'text-success'

  return (
    <div className="grid gap-3">
      <p className={`flex items-center gap-2.5 text-xl font-semibold ${tone}`}>
        <Icon className="size-6 shrink-0" />
        {t(`jobs.status.${job.status}`)}
      </p>
      <JobError job={job} />
      {r?.outputs.length ? (
        <div className="grid gap-1">
          <span className="text-xs text-muted-foreground">{t('jobs.outputs')}</span>
          {r.outputs.map((o) => (
            <span key={o} className="data flex items-center gap-2 text-sm">
              <FileCheck2 aria-hidden className="size-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0">
                {o === r.subtitle ? (
                  <span className="mr-1.5 text-xs text-muted-foreground">
                    {t('jobs.subtitleFile')}
                  </span>
                ) : null}
                <FileName text={o} />
              </span>
            </span>
          ))}
        </div>
      ) : null}
      {r?.preflight ? (
        <CostComparison estimate={r.preflight} usage={r.usage} status={job.status} />
      ) : r?.usage ? (
        <p className="data text-sm text-muted-foreground">
          {t('jobs.costCompare.line', { actual: `US$ ${formatUsd(r.usage.cost, i18n.language)}` })}
          {r.usage.costIncomplete ? ` · ${t('jobs.costIncomplete')}` : ''}
        </p>
      ) : null}
      {funnel ? (
        <p className="data text-xs text-muted-foreground">
          <LineFunnelInline funnel={funnel} />
        </p>
      ) : null}
      {onRetranslate && reusedCache ? (
        <div>
          <Button variant="outline" size="sm" disabled={retranslating} onClick={onRetranslate}>
            {t('preflight.skipCache')}
          </Button>
        </div>
      ) : null}
      {r?.lineRetry ? (
        <p className="data text-sm text-muted-foreground">
          {[
            t('jobs.lineRetry', { count: r.lineRetry.lines, translated: r.lineRetry.translated }),
            ...(r.lineRetry.usage?.requests
              ? [`US$ ${formatUsd(r.lineRetry.usage.cost, i18n.language)}`]
              : [])
          ].join(' · ')}
        </p>
      ) : null}
      {losses.map((w) => (
        <p key={jobWarningText(w, t)} className="flex gap-1.5 text-sm text-warning">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          {jobWarningText(w, t)}
        </p>
      ))}
      {r?.failedLines?.length ? (
        <div className="grid justify-items-start gap-2">
          <FailedLines lines={r.failedLines} />
          {onRetryLines && job.status === 'completed-with-warnings' ? (
            <Button variant="outline" size="sm" disabled={retryingLines} onClick={onRetryLines}>
              {t('jobs.retryLines', { count: r.failedLines.length })}
            </Button>
          ) : null}
        </div>
      ) : null}
      {r?.consistency?.terms.length && !r.consistencyDismissed ? (
        <TermConsistency jobId={job.id} report={r.consistency} mediaTitle={job.media?.title} />
      ) : null}
      {warnings.length ? (
        <Disclosure summary={t('jobs.warnings')} className="text-xs text-muted-foreground">
          <ul className="mt-1 grid list-disc gap-0.5 pl-5">
            {[...new Set(warnings.map((w) => jobWarningText(w, t)))].map((text) => (
              <li key={text}>{text}</li>
            ))}
          </ul>
        </Disclosure>
      ) : null}
    </div>
  )
}

const isFormattingLoss = (w: JobWarning | string): boolean =>
  typeof w !== 'string' && (w.code === 'mp4-extracted' || w.code === 'mp4-originals')

/** Lines left in the original language, folded under their count: where, why and the text. */
export function FailedLines({ lines }: { lines: readonly FailedLine[] }): React.JSX.Element {
  const { t } = useTranslation()
  return (
    <Disclosure
      className="grid gap-2 text-sm"
      summaryClassName="text-warning"
      summary={
        <>
          <AlertTriangle className="size-4 shrink-0" />
          {t('jobs.untranslated', { count: lines.length })}
        </>
      }
    >
      <ul className="mt-2 grid max-h-64 gap-1 overflow-y-auto">
        {lines.map((l) => (
          <li
            key={l.cueId}
            className="grid min-w-0 gap-0.5 rounded-md px-2 py-1.5 text-xs odd:bg-muted/40"
          >
            <span className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
              {l.location ? (
                <span className="data">{t('coverage.line', { line: l.location.line })}</span>
              ) : null}
              {l.location?.startMs !== undefined ? (
                <span className="data">{formatTimecode(l.location.startMs)}</span>
              ) : null}
              <span className="text-warning">{t(`coverage.reason.${l.reason}`)}</span>
            </span>
            {l.excerpt ? (
              <code className="data break-words whitespace-pre-wrap text-foreground/90">
                {l.excerpt}
              </code>
            ) : (
              <span className="text-muted-foreground">{t('jobs.noExcerpt', { id: l.cueId })}</span>
            )}
          </li>
        ))}
      </ul>
    </Disclosure>
  )
}
