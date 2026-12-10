import { memo, useCallback, useLayoutEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { useVirtualizer } from '@tanstack/react-virtual'
import { ArrowDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { LogLevel } from '@shared/ipc-contract'
import { Disclosure } from '@renderer/components/common/disclosure'
import { Badge } from '@renderer/components/ui/badge'
import { Button } from '@renderer/components/ui/button'
import type { LogLine as LogLineData } from '@renderer/data/logs'
import { cn } from '@renderer/lib/utils'

const TONE: Record<LogLevel, 'muted' | 'primary' | 'warning' | 'destructive'> = {
  debug: 'muted',
  info: 'muted',
  warn: 'warning',
  error: 'destructive'
}
/** Closer than this to the bottom counts as "at the end": new lines keep the view pinned there. */
const FOLLOW_SLACK_PX = 32
/** First guess for a one-line row, before it is measured. */
const ROW_ESTIMATE_PX = 30

/** Time of day in the app language (not the OS locale), so it reads like the rest of the app. */
const clock = (iso: string, locale: string): string => {
  const d = new Date(iso)
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleTimeString(locale, { hour12: false })
}

/**
 * The log box: only the rows in view (plus a few) are in the DOM, measured as they render so an
 * opened "Details" pushes the rows below it. `notice` (loading, error, empty) replaces the rows.
 */
export function LogView({
  lines,
  notice,
  className
}: {
  lines: LogLineData[]
  notice: React.ReactNode
  /** Height of the box: a screen fills the page, an inspector section sets its own. */
  className?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  const logBox = useRef<HTMLDivElement>(null)
  // Follow the end like `tail -f` while the reader is at it; scrolling up stops following.
  const [following, setFollowing] = useState(true)

  // TanStack Virtual hands out fresh functions each render; this component opts out of the
  // compiler's memoization on purpose (rows are memoized by hand, `measureElement` is stable).
  // eslint-disable-next-line react-hooks/incompatible-library
  const virtualizer = useVirtualizer({
    count: lines.length,
    getScrollElement: () => logBox.current,
    estimateSize: () => ROW_ESTIMATE_PX,
    getItemKey: (i) => lines[i].id,
    overscan: 8,
    // Scrolled up: lines dropped from the top (past 2,000) must not move what is being read.
    anchorTo: following ? 'start' : 'end'
  })
  const totalSize = virtualizer.getTotalSize()

  // Scrolls the log box itself, vertically only: `scrollIntoView` also moved `scrollLeft` and
  // every ancestor, clipping the start of each line. Runs again when rows are measured, since a
  // measured row can be taller than the estimate.
  useLayoutEffect(() => {
    const box = logBox.current
    if (following && box) box.scrollTop = box.scrollHeight
  }, [following, lines, totalSize])

  const onScroll = useCallback(() => {
    const box = logBox.current
    if (!box) return
    setFollowing(box.scrollHeight - box.scrollTop - box.clientHeight < FOLLOW_SLACK_PX)
  }, [])

  return (
    <div className={cn('relative flex min-h-0 min-w-0 flex-1', className)}>
      <div
        ref={logBox}
        onScroll={onScroll}
        className="min-h-0 min-w-0 flex-1 overflow-x-hidden overflow-y-auto rounded-md border bg-card/92 data text-xs"
        role="log"
        aria-live="off"
      >
        {notice ?? (
          <ul className="relative min-w-0" style={{ height: totalSize }}>
            {virtualizer.getVirtualItems().map((v) => (
              <LogLine
                key={v.key}
                entry={lines[v.index]}
                index={v.index}
                start={v.start}
                measure={virtualizer.measureElement}
              />
            ))}
          </ul>
        )}
      </div>
      {!following && !notice ? (
        <Button
          size="sm"
          className="absolute right-4 bottom-3 font-sans shadow-sm"
          onClick={() => setFollowing(true)}
        >
          <ArrowDown aria-hidden />
          {t('logsPage.toEnd')}
        </Button>
      ) : null}
    </div>
  )
}

interface LogLineProps {
  entry: LogLineData
  index: number
  /** Offset from the top of the list, in px. */
  start: number
  /** Measures the row now and again when its height changes (details opened or closed). */
  measure: (el: Element | null) => void
}

/** One row. Memoized: lines are immutable and keep their identity, so only new rows render. */
const LogLine = memo(function LogLine({
  entry: e,
  index,
  start,
  measure
}: LogLineProps): React.JSX.Element {
  const { t, i18n } = useTranslation()
  return (
    <li
      ref={measure}
      data-index={index}
      className="absolute top-0 left-0 grid w-full min-w-0 grid-cols-1 gap-1 border-b border-border/60 px-3 py-1.5"
      style={{ transform: `translateY(${start}px)` }}
    >
      <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 sm:flex-nowrap">
        <span className="shrink-0 text-muted-foreground tabular-nums">
          {clock(e.time, i18n.language)}
        </span>
        <Badge tone={TONE[e.level]} className="w-12 shrink-0 justify-center font-sans uppercase">
          {e.level}
        </Badge>
        <span className="min-w-0 truncate text-muted-foreground sm:w-16 sm:shrink-0">
          {e.scope}
        </span>
        <span className="min-w-0 basis-full whitespace-pre-wrap [overflow-wrap:anywhere] sm:flex-1 sm:basis-0">
          {e.msg}
        </span>
        {e.jobId ? (
          <Link
            to="/queue"
            search={{ job: e.jobId }}
            className="shrink-0 font-sans text-primary hover:underline"
          >
            {t('logsPage.job', { id: e.jobId.slice(0, 8) })}
          </Link>
        ) : null}
      </div>
      {e.detail ? (
        <Disclosure
          className="min-w-0 pl-2 sm:pl-[8.5rem]"
          summaryClassName="font-sans text-muted-foreground"
          summary={t('logsPage.details')}
        >
          <pre className="mt-1 max-w-full min-w-0 overflow-x-auto whitespace-pre-wrap [overflow-wrap:anywhere] text-muted-foreground">
            {e.detail}
          </pre>
        </Disclosure>
      ) : null}
    </li>
  )
})
