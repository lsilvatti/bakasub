import { useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '@renderer/lib/utils'

/** Text cut to a few lines with a "Show more" toggle that appears only when it overflows. */
export function ClampedText({
  children,
  className
}: {
  children: string
  className?: string
}): React.JSX.Element {
  const { t } = useTranslation()
  const ref = useRef<HTMLParagraphElement>(null)
  const [expanded, setExpanded] = useState(false)
  const [overflows, setOverflows] = useState(false)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el || expanded) return
    const measure = (): void => setOverflows(el.scrollHeight > el.clientHeight + 1)
    measure()
    if (typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [children, expanded])

  return (
    <div className="grid justify-items-start gap-1">
      <p
        ref={ref}
        className={cn(
          'max-w-prose text-sm leading-relaxed',
          !expanded && 'line-clamp-3',
          className
        )}
      >
        {children}
      </p>
      {overflows || expanded ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((v) => !v)}
          className="rounded-sm text-xs text-violet hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
        >
          {expanded ? t('media.showLess') : t('media.showMore')}
        </button>
      ) : null}
    </div>
  )
}
