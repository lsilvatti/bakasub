import { useId, useState, useSyncExternalStore } from 'react'
import { AlertTriangle, ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Collapse } from '@renderer/components/common/collapse'
import { cn } from '@renderer/lib/utils'
import { visibleRows, type SummaryRow } from './summary-rows'

const COMPACT_QUERY = '(max-width: 1023px)'

function subscribeCompact(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const mql = window.matchMedia(COMPACT_QUERY)
  mql.addEventListener?.('change', onChange)
  return () => mql.removeEventListener?.('change', onChange)
}

function getCompactSnapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia(COMPACT_QUERY).matches
}

/**
 * The wizard summary: one row per choice already made, linking back to its step. A row shows
 * once its step was reached (`furthest`) and its value exists, so the list grows with the
 * wizard and never lists a default the user has not seen yet. Below `lg`, it sits at the top
 * of the wizard inside a `Collapse` disclosure so choices stay reachable without scrolling past
 * the step actions; on desktop it remains the sticky side column.
 */
export function SummaryList<S extends string>({
  id,
  title,
  empty,
  rows,
  steps,
  furthest,
  current,
  stepLabel,
  canGo,
  onGo
}: {
  id: string
  title: string
  /** Shown while no row qualifies. */
  empty: string
  rows: readonly SummaryRow<S>[]
  steps: readonly S[]
  furthest: number
  current: S
  stepLabel: (s: S) => string
  canGo: (s: S) => boolean
  onGo: (s: S) => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const compact = useSyncExternalStore(subscribeCompact, getCompactSnapshot, () => false)
  const [open, setOpen] = useState(false)
  const panelId = useId()
  const shown = visibleRows(rows, steps, furthest)
  const firstWarn = shown.find((r) => r.warn)?.warn

  const list =
    shown.length === 0 ? (
      <p className="px-2 text-sm text-muted-foreground">{empty}</p>
    ) : (
      <ul className="grid grid-cols-[minmax(0,1fr)] gap-1">
        {shown.map((r) => {
          const go = canGo(r.step)
          return (
            <li key={r.label}>
              <button
                type="button"
                disabled={!go}
                onClick={() => {
                  onGo(r.goTo ?? r.step)
                  if (compact) setOpen(false)
                }}
                aria-label={`${r.label}: ${r.value}. ${t('translate.summary.edit', { step: stepLabel(r.goTo ?? r.step) })}`}
                className={cn(
                  'grid w-full grid-cols-[minmax(0,1fr)] gap-0.5 rounded-md px-2 py-1.5 text-left disabled:cursor-default',
                  go && 'hover:bg-accent',
                  current === (r.goTo ?? r.step) && 'bg-accent/60'
                )}
              >
                <span className="text-[11px] text-muted-foreground">{r.label}</span>
                <span className="flex min-w-0 items-baseline gap-1.5 text-sm">
                  <span
                    className={cn('min-w-0 truncate', r.mono && 'data text-xs')}
                    title={r.value}
                  >
                    {r.value}
                  </span>
                  {r.action ? (
                    <>
                      <span aria-hidden>·</span>
                      <span className="shrink-0 text-primary underline">{r.action}</span>
                    </>
                  ) : null}
                </span>
                {r.detail ? (
                  <span
                    className={cn('truncate text-xs text-muted-foreground', r.mono && 'data')}
                    title={r.detail}
                  >
                    {r.detail}
                  </span>
                ) : null}
                {r.warn ? (
                  <span className="flex items-center gap-1 text-xs text-warning">
                    <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
                    {r.warn}
                  </span>
                ) : null}
              </button>
            </li>
          )
        })}
      </ul>
    )

  if (compact) {
    const preview = shown.length > 0 ? shown.map((r) => r.value).join(' · ') : empty
    return (
      <aside
        aria-labelledby={id}
        className="order-first grid grid-cols-[minmax(0,1fr)] content-start rounded-md border bg-card/92 px-3.5 lg:sticky lg:top-6 lg:order-none"
      >
        <h2 className="min-w-0">
          <button
            type="button"
            aria-expanded={open}
            aria-controls={panelId}
            onClick={() => setOpen((o) => !o)}
            className="flex min-h-11 w-full items-center gap-3 py-2.5 text-left"
          >
            <span className="grid min-w-0 flex-1 gap-0.5">
              <span className="flex flex-wrap items-baseline gap-x-2 text-sm font-semibold">
                <span id={id}>{title}</span>
                {shown.length > 0 ? (
                  <span className="text-xs font-normal text-muted-foreground">
                    {t('translate.summary.count', { count: shown.length })}
                  </span>
                ) : null}
              </span>
              {!open ? (
                <span
                  className="truncate text-xs font-normal text-muted-foreground"
                  title={preview}
                >
                  {preview}
                </span>
              ) : null}
              {!open && firstWarn ? (
                <span className="flex items-center gap-1 text-xs font-normal text-warning">
                  <AlertTriangle className="size-3.5 shrink-0" aria-hidden />
                  <span className="min-w-0 truncate">{firstWarn}</span>
                </span>
              ) : null}
            </span>
            <ChevronDown
              aria-hidden
              className={cn(
                'size-4 shrink-0 text-muted-foreground transition-transform',
                open && 'rotate-180'
              )}
            />
          </button>
        </h2>
        <Collapse
          open={open}
          id={panelId}
          className="grid grid-cols-[minmax(0,1fr)] border-t py-2.5"
        >
          {list}
        </Collapse>
      </aside>
    )
  }

  return (
    <aside
      aria-labelledby={id}
      className="order-first grid grid-cols-[minmax(0,1fr)] content-start gap-3 rounded-md border bg-card/92 p-4 lg:sticky lg:top-6 lg:order-none"
    >
      <h2 id={id} className="text-sm font-semibold">
        {title}
      </h2>
      {list}
    </aside>
  )
}
