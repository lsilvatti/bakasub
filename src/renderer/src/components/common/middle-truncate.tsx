import { cn } from '@renderer/lib/utils'

/**
 * One line that loses its middle instead of its end, so the episode number and the extension of a
 * file name stay readable. The full text is the tooltip.
 */
export function MiddleTruncate({
  text,
  tail = 18,
  className
}: {
  text: string
  /** Characters at the end that are never cut. */
  tail?: number
  className?: string
}): React.JSX.Element {
  const cut = Math.max(0, text.length - tail)
  return (
    <span title={text} className={cn('flex min-w-0', className)}>
      <span className="overflow-hidden text-ellipsis whitespace-pre">{text.slice(0, cut)}</span>
      <span className="shrink-0 whitespace-pre">{text.slice(cut)}</span>
    </span>
  )
}
