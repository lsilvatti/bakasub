import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Collapse } from '@renderer/components/common/collapse'
import { cn } from '@renderer/lib/utils'

/**
 * A folded section: a toggle button (`aria-expanded`, `aria-controls`) over a `Collapse` panel,
 * the shared replacement for native `<details>`. Closed, its content is not in the DOM.
 * `open` forces the section open when it turns true (e.g. a validation error inside it); after
 * that the person decides.
 */
export function Disclosure({
  summary,
  open: forced,
  className,
  summaryClassName,
  children
}: {
  summary: React.ReactNode
  open?: boolean
  className?: string
  summaryClassName?: string
  children: React.ReactNode
}): React.JSX.Element {
  const [open, setOpen] = useState(forced === true)
  const [lastForced, setLastForced] = useState(forced === true)
  // Only the turn of `forced` counts: a re-render while it stays true does not reopen it.
  if ((forced === true) !== lastForced) {
    setLastForced(forced === true)
    if (forced) setOpen(true)
  }
  const panel = useId()
  return (
    <div className={className}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen((o) => !o)}
        className={cn('flex w-fit cursor-pointer items-center gap-1.5 text-left', summaryClassName)}
      >
        <ChevronDown
          aria-hidden
          className={cn('size-3.5 shrink-0 transition-transform', open && 'rotate-180')}
        />
        {summary}
      </button>
      <Collapse open={open} id={panel}>
        {children}
      </Collapse>
    </div>
  )
}
