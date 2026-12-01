import { useTranslation } from 'react-i18next'
import { formatInt } from '@renderer/lib/format'
import { cn } from '@renderer/lib/utils'
import type { LineFunnel } from './line-funnel-counts'

/** The line count as a column: every stage by name, the one that costs money last and strongest. */
export function LineFunnelList({
  funnel,
  cacheSkipped = false
}: {
  funnel: LineFunnel
  /** The job ignores saved translations, so there is no "from the cache" part. */
  cacheSkipped?: boolean
}): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const rows = [{ stage: 'file' as const, count: funnel.file }, ...funnel.parts]
  return (
    <div className="grid gap-1.5">
      <ul className="grid gap-0.5">
        {rows.map(({ stage, count }) => (
          <li
            key={stage}
            className={cn(
              'flex items-baseline justify-between gap-3 text-xs',
              stage === 'toAi' ? 'text-sm font-semibold' : 'text-muted-foreground',
              stage === 'untranslated' && 'text-warning'
            )}
          >
            <span>
              {t(`lineCount.list.${stage}`)}
              {stage === 'copies' ? (
                <span className="font-normal"> {t('lineCount.list.copiesHint')}</span>
              ) : null}
            </span>
            <span className="font-mono tabular-nums">
              {count === null ? '—' : formatInt(count, i18n.language)}
            </span>
          </li>
        ))}
      </ul>
      {funnel.changed ? (
        <p className="text-xs text-muted-foreground">
          {t('lineCount.list.changed', { count: funnel.changed })}
        </p>
      ) : null}
      {cacheSkipped ? (
        <p className="text-xs text-muted-foreground">{t('preflight.cacheSkipped')}</p>
      ) : null}
    </div>
  )
}

/** The same count in one wrapping line, for rows and results. */
export function LineFunnelInline({
  funnel,
  extra = []
}: {
  funnel: LineFunnel
  /** Other facts about the same job, after the lines. */
  extra?: readonly string[]
}): React.JSX.Element {
  const { t } = useTranslation()
  const file =
    funnel.file === null
      ? t('lineCount.inline.fileUnknown')
      : t('lineCount.inline.file', { count: funnel.file })
  const parts = funnel.parts.map(({ stage, count }) => t(`lineCount.inline.${stage}`, { count }))
  const changed = funnel.changed ? [t('lineCount.inline.changed', { count: funnel.changed })] : []
  return (
    <span className="font-mono tabular-nums">
      {[file, ...parts, ...changed, ...extra].join(' · ')}
    </span>
  )
}
