import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@renderer/components/ui/button'

/** Everything about an estimate that does not change the decision, collapsed. */
export function ReviewDetails({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const Chevron = open ? ChevronDown : ChevronRight
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-3">
      <Button
        size="sm"
        variant="ghost"
        className="w-fit px-1"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <Chevron />
        {t('preflight.details')}
      </Button>
      {open ? (
        <div className="grid grid-cols-[minmax(0,1fr)] gap-4 border-t pt-3">{children}</div>
      ) : null}
    </div>
  )
}
