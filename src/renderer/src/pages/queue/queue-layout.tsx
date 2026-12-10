import { useEffect, useRef, useState, type ReactNode } from 'react'
import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent } from '@renderer/components/ui/dialog'
import { Button } from '@renderer/components/ui/button'
import { cn } from '@renderer/lib/utils'

/** Content width (px) from which the detail sits beside the list; narrower, it is a drawer. */
const SIDE_BY_SIDE_MIN = 832

/**
 * The list of the Queue or of History, with the detail of the selected job beside it (wide) or
 * in a drawer (narrow). `list` receives `compact`: the list is narrow, so rows show less.
 */
export function QueueLayout({
  list,
  detail,
  open,
  onClose
}: {
  list: (compact: boolean) => ReactNode
  /** The detail of the selected job. */
  detail: ReactNode
  /** A job is selected. */
  open: boolean
  onClose: () => void
}): React.JSX.Element {
  const { t } = useTranslation()
  const root = useRef<HTMLDivElement>(null)
  // Unmeasured (first paint, tests) counts as wide.
  const [wide, setWide] = useState(true)
  useEffect(() => {
    const el = root.current
    if (!el || typeof ResizeObserver === 'undefined') return
    const ro = new ResizeObserver(([entry]) => {
      const w = entry?.contentRect.width ?? 0
      if (w > 0) setWide(w >= SIDE_BY_SIDE_MIN)
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  // The list beside the open detail: narrow, so rows show only what is needed.
  const compact = open && wide

  return (
    <div ref={root} className="flex h-full min-h-0">
      <section
        className={cn(
          'flex min-w-0 flex-col p-3',
          compact ? 'w-[24rem] max-w-[45%] shrink-0' : 'flex-1'
        )}
      >
        <div className="flex max-h-full min-h-0 flex-col self-stretch overflow-hidden rounded-md border bg-card/92">
          {list(compact)}
        </div>
      </section>
      {compact ? (
        <aside aria-label={t('queue.detail')} className="relative min-w-0 flex-1 overflow-y-auto">
          <div className="relative p-3">
            <div className="rounded-md border bg-card/92 p-4">
              <div className="mb-2 flex justify-end">
                <Button variant="ghost" size="sm" onClick={onClose}>
                  <X />
                  {t('actions.close')}
                </Button>
              </div>
              {detail}
            </div>
          </div>
        </aside>
      ) : null}
      <Dialog open={open && !wide} onOpenChange={(next) => !next && onClose()}>
        <DialogContent
          title={t('queue.detail')}
          className="top-0 right-0 left-auto h-dvh max-h-none w-[min(28rem,100vw)] translate-x-0 translate-y-0 content-start rounded-none border-y-0 border-r-0 pb-[max(1rem,env(safe-area-inset-bottom))]"
        >
          {detail}
        </DialogContent>
      </Dialog>
    </div>
  )
}
