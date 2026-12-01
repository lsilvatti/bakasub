import { useState } from 'react'
import { AlertTriangle } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { CoverageEntry, CoverageReport } from '@shared/ipc-contract'
import { Button } from '@renderer/components/ui/button'
import { formatTimecode } from '@renderer/lib/format'
import { cn } from '@renderer/lib/utils'

/** Lines that stay in the original language: the user should look at them. */
export function KeptLines({ report }: { report: CoverageReport }): React.JSX.Element | null {
  const { t } = useTranslation()
  const total = report.totals.untranslated
  if (total === 0) return null
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-1" aria-label={t('coverage.heading')}>
      <h3 className="flex items-center gap-1.5 text-sm text-warning">
        <AlertTriangle className="size-4 shrink-0" aria-hidden />
        {t('coverage.kept', { count: total })}
      </h3>
      <LineList report={report} status="untranslated" total={total} />
    </section>
  )
}

/** Lines with nothing to translate, only on request. */
export function SkippedLines({ report }: { report: CoverageReport }): React.JSX.Element | null {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const total = report.totals.skipped
  if (total === 0) return null
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-1">
      <Button
        size="sm"
        variant="ghost"
        className="w-fit px-1"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        {open ? t('coverage.hideSkipped') : t('coverage.showSkipped')}
      </Button>
      {open ? <LineList report={report} status="skipped" total={total} /> : null}
    </section>
  )
}

/** Line, timecode, reason and the subtitle text, one entry per row. */
function LineList({
  report,
  status,
  total
}: {
  report: CoverageReport
  status: CoverageEntry['status']
  total: number
}): React.JSX.Element {
  const { t } = useTranslation()
  const entries = report.entries.filter((e) => e.status === status)
  return (
    <>
      {entries.length > 0 ? (
        <ul
          className="grid max-h-40 grid-cols-[minmax(0,1fr)] divide-y overflow-y-auto"
          // Focusable so the list scrolls with the keyboard.
          tabIndex={0}
        >
          {entries.map((e, i) => (
            <li key={i} className="grid grid-cols-[minmax(0,1fr)] gap-0.5 py-1.5 text-xs">
              <span className="flex flex-wrap items-center gap-x-2 text-muted-foreground">
                <span className="font-mono tabular-nums">
                  {t('coverage.line', { line: e.location.line })}
                </span>
                {e.location.startMs !== undefined ? (
                  <span className="font-mono tabular-nums">
                    {formatTimecode(e.location.startMs)}
                  </span>
                ) : null}
                <span className={cn(e.severity === 'warn' && 'text-warning')}>
                  {t(`coverage.reason.${e.reason}`)}
                </span>
                {e.outcome === 'omitted' ? (
                  <span className="ml-auto">{t('coverage.omitted')}</span>
                ) : null}
              </span>
              <code className="truncate font-mono text-foreground/90">{e.excerpt}</code>
            </li>
          ))}
        </ul>
      ) : null}
      {report.truncated && entries.length < total ? (
        <p className="text-xs text-muted-foreground">
          {t('coverage.truncated', { shown: entries.length, total })}
        </p>
      ) : null}
    </>
  )
}
