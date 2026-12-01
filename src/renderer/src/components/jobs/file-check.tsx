import { useState } from 'react'
import { AlertTriangle, ChevronDown, ChevronRight, Info, OctagonAlert } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type {
  DetectedEncoding,
  DiagnosticSeverity,
  ParserDiagnostic,
  SubtitleInspection
} from '@shared/ipc-contract'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import { useInspectSubtitle } from '@renderer/data/media'
import { errorMessage } from '@renderer/i18n/error-message'
import { formatDecimal } from '@renderer/lib/format'
import { cn } from '@renderer/lib/utils'

const CONFIDENCE_TONE = {
  certain: 'success',
  high: 'success',
  medium: 'warning',
  low: 'destructive'
} as const

const SEVERITY_STYLE: Record<DiagnosticSeverity, { icon: typeof Info; className: string }> = {
  info: { icon: Info, className: 'text-muted-foreground' },
  warn: { icon: AlertTriangle, className: 'text-warning' },
  error: { icon: OctagonAlert, className: 'text-destructive' }
}

/** Detected encoding with its confidence; a low or medium one gets a visible warning. */
export function EncodingIndicator({ encoding }: { encoding: DetectedEncoding }): React.JSX.Element {
  const { t, i18n } = useTranslation()
  const name = encoding.name.toUpperCase()
  const score =
    encoding.score === null ? '' : formatDecimal(encoding.score, i18n.language, { digits: 2 })
  const warn =
    encoding.confidence === 'low'
      ? t('fileCheck.lowWarn', { name, score })
      : encoding.confidence === 'medium'
        ? t('fileCheck.medWarn', { name })
        : null
  return (
    <div className="grid gap-2">
      <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
        <span className="text-muted-foreground">{t('fileCheck.encHeading')}:</span>
        <span className="font-medium">{name}</span>
        <Badge tone={CONFIDENCE_TONE[encoding.confidence]}>
          {t(`fileCheck.conf.${encoding.confidence}`)}
        </Badge>
        {encoding.bom ? <Badge>{t('fileCheck.bom')}</Badge> : null}
        <span className="text-xs text-muted-foreground">{t(`fileCheck.eol.${encoding.eol}`)}</span>
      </p>
      {warn ? (
        <p
          role="alert"
          className={cn(
            'flex gap-2 rounded-md px-3 py-2 text-sm',
            encoding.confidence === 'low'
              ? 'bg-destructive/10 text-destructive'
              : 'bg-warning/10 text-warning'
          )}
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          {warn}
        </p>
      ) : null}
    </div>
  )
}

function DiagnosticRow({ d }: { d: ParserDiagnostic }): React.JSX.Element {
  const { t } = useTranslation()
  const { icon: Icon, className } = SEVERITY_STYLE[d.severity]
  const message = t(`fileCheck.code.${d.code}`, {
    defaultValue: t('fileCheck.unknown', { code: d.code })
  })
  return (
    <li className="flex items-start gap-2 py-1.5 text-xs">
      <Icon className={cn('mt-0.5 size-3.5 shrink-0', className)} aria-hidden />
      <span className="sr-only">{t(`fileCheck.sev.${d.severity}`)}</span>
      <span className="grid gap-0.5">
        <span className="text-foreground/90">{message}</span>
        <span className="text-muted-foreground">
          {t('coverage.line', { line: d.line })} · {t('fileCheck.col', { column: d.column })} ·{' '}
          {d.fix === 'auto' ? t('fileCheck.fixAuto') : t('fileCheck.fixReport')}
        </span>
      </span>
    </li>
  )
}

/** Collapsible list of the parser's diagnostics (severity, line, message). */
export function DiagnosticsList({
  diagnostics
}: {
  diagnostics: SubtitleInspection['diagnostics']
}): React.JSX.Element {
  const { t } = useTranslation()
  const { totals, items, truncated } = diagnostics
  const total = totals.error + totals.warn + totals.info
  const [open, setOpen] = useState(false)
  if (total === 0) return <p className="text-sm text-muted-foreground">{t('fileCheck.diagNone')}</p>
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <section className="grid gap-2" aria-label={t('fileCheck.diagHeading')}>
      <Button
        size="sm"
        variant="ghost"
        className="w-fit justify-start px-1"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Chevron className="size-4" />
        <span className="font-medium">{t('fileCheck.diagHeading')}</span>
        <span
          className={cn(
            'text-xs',
            totals.error > 0
              ? 'text-destructive'
              : totals.warn > 0
                ? 'text-warning'
                : 'text-muted-foreground'
          )}
        >
          {[
            t('fileCheck.diagErrors', { count: totals.error }),
            t('fileCheck.diagWarnings', { count: totals.warn }),
            t('fileCheck.diagNotes', { count: totals.info })
          ].join(', ')}
        </span>
      </Button>
      {open ? (
        <>
          <ul className="grid max-h-64 divide-y overflow-y-auto">
            {items.map((d, i) => (
              <DiagnosticRow key={i} d={d} />
            ))}
          </ul>
          {truncated ? (
            <p className="text-xs text-muted-foreground">
              {t('fileCheck.truncated', { count: items.length })}
            </p>
          ) : null}
        </>
      ) : null}
    </section>
  )
}

const doubtful = ({ confidence }: DetectedEncoding): boolean =>
  confidence === 'low' || confidence === 'medium'

const troubled = ({ totals }: SubtitleInspection['diagnostics']): boolean =>
  totals.error + totals.warn > 0

/**
 * What is wrong with a subtitle file (doubtful encoding, parser errors and warnings), inspected on
 * demand and never blocking the flow. Nothing for a clean file: its facts are in `FileCheck`.
 */
export function FileWarnings({ path }: { path: string }): React.JSX.Element | null {
  const { t } = useTranslation()
  const data = useInspectSubtitle(path).data
  if (!data) return null
  const { encoding, diagnostics } = data
  if (!doubtful(encoding) && !troubled(diagnostics)) return null
  return (
    <section className="grid grid-cols-[minmax(0,1fr)] gap-2" aria-label={t('fileCheck.heading')}>
      {doubtful(encoding) ? <EncodingIndicator encoding={encoding} /> : null}
      {troubled(diagnostics) ? <DiagnosticsList diagnostics={diagnostics} /> : null}
    </section>
  )
}

/** The rest of the file check, for the review details: whatever `FileWarnings` does not show. */
export function FileCheck({ path }: { path: string }): React.JSX.Element | null {
  const { t } = useTranslation()
  const query = useInspectSubtitle(path)
  if (query.isPending)
    return <p className="text-xs text-muted-foreground">{t('fileCheck.loading')}</p>
  if (query.isError)
    return (
      <p className="text-xs text-muted-foreground">
        {t('fileCheck.failed', { message: errorMessage(query.error) })}
      </p>
    )
  const { encoding, diagnostics } = query.data
  if (doubtful(encoding) && troubled(diagnostics)) return null
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-2">
      {doubtful(encoding) ? null : <EncodingIndicator encoding={encoding} />}
      {troubled(diagnostics) ? null : <DiagnosticsList diagnostics={diagnostics} />}
    </div>
  )
}
