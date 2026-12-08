import { cn } from '@renderer/lib/utils'

const EPISODE = /S\d{1,3}E\d{1,3}|\b\d{1,2}x\d{2,3}\b|\bE(?:P)?\d{2,3}\b/i
const MAX_TAIL = 30

/** Characters kept at the end: from the episode marker on when it fits, else the default. */
function tailFor(text: string, tail: number): number {
  const at = text.search(EPISODE)
  if (at < 0) return tail
  return Math.min(MAX_TAIL, Math.max(tail, text.length - at))
}

/**
 * One line that loses its middle instead of its end, so the episode number and the extension of a
 * file name stay readable. The full text is the tooltip.
 */
export function MiddleTruncate({
  text,
  tail = 18,
  title,
  className
}: {
  text: string
  /** Characters at the end that are never cut (more, up to 30, to keep the episode marker). */
  tail?: number
  /** Tooltip with the full value; defaults to `text`. */
  title?: string
  className?: string
}): React.JSX.Element {
  const cut = Math.max(0, text.length - tailFor(text, tail))
  return (
    <span title={title ?? text} className={cn('flex min-w-0', className)}>
      <span className="overflow-hidden text-ellipsis whitespace-pre">{text.slice(0, cut)}</span>
      {/* Narrower than the tail alone: it loses its start, never the extension. */}
      <span className="flex max-w-full shrink-0 justify-end overflow-hidden">
        <span className="shrink-0 whitespace-pre">{text.slice(cut)}</span>
      </span>
    </span>
  )
}
