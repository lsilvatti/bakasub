import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Collapse } from '@renderer/components/common/collapse'
import { cn } from '@renderer/lib/utils'

/**
 * A collapsed "More options" disclosure: the toggle carries a one-line summary of the values
 * inside, so nothing hidden is a surprise. No box of its own (it sits inside a card).
 */
export function MoreOptions({
  summary,
  children
}: {
  summary: string
  children: React.ReactNode
}): React.JSX.Element {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const panel = useId()
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] border-t pt-4">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panel}
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-3 text-left"
      >
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="text-sm font-medium">{t('translate.output.more')}</span>
          <span className="truncate text-xs text-muted-foreground" title={summary}>
            {summary}
          </span>
        </span>
        <ChevronDown
          aria-hidden
          className={cn('size-4 shrink-0 transition-transform', open && 'rotate-180')}
        />
      </button>
      {/* The gap lives inside the panel, so it grows with it instead of jumping. */}
      <Collapse open={open} id={panel} className="grid grid-cols-[minmax(0,1fr)] gap-3 pt-3">
        {children}
      </Collapse>
    </div>
  )
}
