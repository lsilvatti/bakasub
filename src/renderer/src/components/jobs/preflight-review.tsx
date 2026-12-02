import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import type {
  CoverageReport,
  JobMemoryMode,
  PreflightEstimate,
  PreflightSampleLine,
  PromptSummary as Prompt,
  SubtitleSyncRisk
} from '@shared/ipc-contract'
import { formatDate, formatDecimal, formatInt } from '@renderer/lib/format'
import { CacheChoice } from './cache-choice'
import { aiFunnelLine, costKind, costRange, type CostKind } from './cost'
import { CostHeadline } from './cost-headline'
import { KeptLines, SkippedLines } from './coverage-list'
import { FileCheck, FileWarnings } from './file-check'
import { LineFunnelList } from './line-funnel'
import { lineFunnel } from './line-funnel-counts'
import { MediaUnavailable, PromptSummary } from './prompt-summary'
import { ReviewDetails } from './review-details'
import { SubtitleStill } from './subtitle-still'
import { Warning } from './warning'

/**
 * What the user decides on: the cost (or that there is none), one line of the funnel, and only
 * what needs a look. Everything else is in the details.
 */
export function PreflightReview({
  estimate: e,
  coverage,
  prompt,
  sample,
  inspectPath,
  syncRisk,
  choices,
  onMemory,
  disabled,
  recalculating = false,
  logsJobId,
  backdropUrl
}: {
  estimate: PreflightEstimate
  coverage: CoverageReport
  /** What goes into the system prompt; `null` for jobs created before it was recorded. */
  prompt?: Prompt | null
  /** A real line that goes to the AI, shown as a subtitle; absent on jobs created before it. */
  sample?: readonly PreflightSampleLine[]
  /** Subtitle file to check for encoding and parser warnings (not available for videos). */
  inspectPath?: string
  /** The source subtitle may be out of sync with the video. */
  syncRisk?: SubtitleSyncRisk
  /** The line of choices (model, preset, languages), between the cost and the cache link. */
  choices?: React.ReactNode
  /** Offers to ignore the cache or to use it again. */
  onMemory?: (memory: JobMemoryMode) => void
  disabled?: boolean
  /** A new estimate is on its way: `estimate` is the one it replaces. */
  recalculating?: boolean
  logsJobId?: string
  /** The title's artwork behind that line. */
  backdropUrl?: string
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const kind = costKind(e)
  const free = kind === 'zero'
  const already = e.lines.cached + e.lines.copies
  const quota = free ? undefined : e.freeQuota

  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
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
          <Cost kind={kind} estimate={e} />
          <p className="data text-sm text-muted-foreground">{aiFunnelLine(e.lines, t)}</p>
        </>
      )}

      {choices}
      {onMemory ? (
        <CacheChoice
          skipped={e.memory === 'skip'}
          available={e.lines.cached > 0}
          onChange={onMemory}
          disabled={disabled}
        />
      ) : null}

      {free || recalculating ? null : <SubtitleStill sample={sample} backdropUrl={backdropUrl} />}

      {syncRisk ? <SyncWarning risk={syncRisk} /> : null}
      {!free && prompt?.media.unavailable ? (
        <MediaUnavailable reason={prompt.media.unavailable} />
      ) : null}
      {quota?.enough === false ? (
        <Warning role="alert">
          {t('preflight.quotaShort', { count: quota.requests, remaining: quota.remaining })}
        </Warning>
      ) : quota?.enough === null ? (
        <p className="text-xs text-muted-foreground">{t('preflight.quotaUnknown')}</p>
      ) : null}
      {inspectPath ? <FileWarnings path={inspectPath} /> : null}
      <KeptLines report={coverage} />

      {free || recalculating ? null : (
        <ReviewDetails>
          <LineFunnelList
            funnel={lineFunnel(
              // Older estimates lack the lines left out; the coverage of the same job has them.
              {
                skipped: coverage.totals.skipped,
                untranslated: coverage.totals.untranslated,
                ...e.lines
              },
              e.cleanup
            )}
            cacheSkipped={e.memory === 'skip'}
          />
          <div className="grid gap-1 text-xs text-muted-foreground">
            <p className="data">
              {[
                `${t('preflight.tokens')}: ${t('preflight.tokensIn', {
                  low: formatInt(e.tokens.input.low, i18n.language),
                  high: formatInt(e.tokens.input.high, i18n.language)
                })}`,
                t('preflight.tokensOut', {
                  low: formatInt(e.tokens.output.low, i18n.language),
                  high: formatInt(e.tokens.output.high, i18n.language)
                }),
                t('preflight.parts', { count: e.lines.chunks })
              ].join(' · ')}
            </p>
            <p>
              {t('preflight.model', {
                model: e.model.id,
                date: e.model.catalogFetchedAt
                  ? formatDate(e.model.catalogFetchedAt, i18n.language)
                  : '—'
              })}
            </p>
            {e.approximate ? <p>{t('preflight.approximate')}</p> : null}
            {quota?.enough ? (
              <p>
                {t('preflight.quotaOk', {
                  remaining: quota.remaining,
                  limit: quota.limit
                })}
              </p>
            ) : null}
          </div>
          {prompt !== undefined ? <PromptSummary prompt={prompt} warn={false} /> : null}
          {inspectPath ? <FileCheck path={inspectPath} /> : null}
          <SkippedLines report={coverage} />
          {logsJobId ? (
            <Link
              to="/logs"
              search={{ job: logsJobId }}
              className="w-fit text-xs text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
            >
              {t('jobs.logs')}
            </Link>
          ) : null}
        </ReviewDetails>
      )}
    </div>
  )
}

function Cost({
  kind,
  estimate
}: {
  kind: Exclude<CostKind, 'zero'>
  estimate: PreflightEstimate
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  return (
    <CostHeadline
      label={t('preflight.cost')}
      amount={kind === 'range'}
      value={
        kind === 'free'
          ? t('preflight.free')
          : kind === 'range'
            ? costRange(estimate.cost!, t, i18n.language)
            : t('preflight.variable')
      }
      hint={kind === 'dynamic' ? t('preflight.variableHint') : undefined}
    />
  )
}

function SyncWarning({ risk }: { risk: SubtitleSyncRisk }): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const rate = (fps: number): string => formatDecimal(Math.round(fps * 1000) / 1000, i18n.language)
  return (
    <Warning role="status">
      {risk.frameRates
        ? t('opensubtitles.fpsMismatch', {
            subtitle: rate(risk.frameRates.subtitle),
            video: rate(risk.frameRates.video)
          })
        : t('preflight.syncRisk')}
    </Warning>
  )
}
