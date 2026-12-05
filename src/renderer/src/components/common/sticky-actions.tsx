import { useEffect, useRef, useState } from 'react'
import { cn } from '@renderer/lib/utils'

/**
 * Action row pinned to the bottom of the scrolling area, so the primary action stays in view on a
 * tall form. It sits at the end of a `p-3.5 sm:p-5` card and bleeds to its edges, 12px above the
 * scroll edge. While the card goes on below it (the bar is pinned), the content above fades into
 * the bar and the card is clipped at the bar (`usePinned`), so it stays closed with its rounding.
 */
export function StickyActions({
  className,
  children
}: {
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  const { ref, pinned } = usePinned()
  return (
    <div
      ref={ref}
      data-pinned={pinned || undefined}
      className={cn(
        'sticky bottom-3 z-10 -mx-3.5 -mb-3.5 flex flex-wrap items-center justify-end gap-2 rounded-b-md border-t bg-card px-3.5 py-3 sm:-mx-5 sm:-mb-5 sm:px-5',
        // Pinned, the bar takes over the card's side and bottom border, so the card closes here.
        pinned && '-mx-[calc(0.875rem+1px)] border-x border-b sm:-mx-[calc(1.25rem+1px)]',
        className
      )}
    >
      <div
        aria-hidden
        className={cn(
          'pointer-events-none absolute inset-x-0 bottom-full h-10 bg-linear-to-t from-card to-transparent opacity-0 transition-opacity duration-180 ease-out-soft',
          pinned && 'opacity-100'
        )}
      />
      {children}
    </div>
  )
}

/**
 * True while the parent card extends below the bar, i.e. the sticky bar is holding its place.
 * Meanwhile the card is clipped at the bar's bottom edge with its own corner radius, so it closes
 * there instead of showing its border and fill running on under the bar.
 */
function usePinned(): { ref: React.RefObject<HTMLDivElement | null>; pinned: boolean } {
  const ref = useRef<HTMLDivElement>(null)
  const [pinned, setPinned] = useState(false)
  useEffect(() => {
    const bar = ref.current
    const card = bar?.parentElement
    if (!bar || !card) return
    let frame = 0
    const measure = (): void => {
      frame = 0
      const below = card.getBoundingClientRect().bottom - bar.getBoundingClientRect().bottom
      const isPinned = below > 2
      const radius = getComputedStyle(card).borderTopLeftRadius || '0px'
      card.style.clipPath = isPinned ? `inset(0 0 ${below}px 0 round 0 0 ${radius} ${radius})` : ''
      setPinned(isPinned)
    }
    const schedule = (): void => {
      if (!frame) frame = requestAnimationFrame(measure)
    }
    measure()
    // Scroll does not bubble: capture catches whichever ancestor scrolls.
    document.addEventListener('scroll', schedule, { capture: true, passive: true })
    window.addEventListener('resize', schedule)
    const resize = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(schedule)
    resize?.observe(card)
    return () => {
      document.removeEventListener('scroll', schedule, { capture: true })
      window.removeEventListener('resize', schedule)
      resize?.disconnect()
      if (frame) cancelAnimationFrame(frame)
      card.style.clipPath = ''
    }
  }, [])
  return { ref, pinned }
}
