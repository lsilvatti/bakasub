import { useLayoutEffect, useRef } from 'react'
import { DURATION, EASE_OUT_SOFT, motionAllowed } from '@renderer/lib/motion'

/**
 * Something that goes through phases (a job: cost review → progress → result). When `phase`
 * changes, the box eases from its old height to the new one and the new content fades in.
 * Renders of the same phase (progress events) never animate.
 */
export function PhaseFrame({
  phase,
  className,
  children
}: {
  phase: string
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)
  const last = useRef<{ phase: string; height: number } | null>(null)

  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const height = el.getBoundingClientRect().height
    const prev = last.current
    last.current = { phase, height }
    if (!prev || prev.phase === phase || !motionAllowed()) return
    el.animate([{ opacity: 0 }, { opacity: 1 }], { duration: DURATION.base, easing: EASE_OUT_SOFT })
    if (Math.abs(prev.height - height) < 1) return
    el.style.overflow = 'clip'
    const resize = el.animate([{ height: `${prev.height}px` }, { height: `${height}px` }], {
      duration: DURATION.base,
      easing: EASE_OUT_SOFT
    })
    const done = (): void => {
      el.style.overflow = ''
    }
    resize.onfinish = done
    resize.oncancel = done
  })

  return (
    <div ref={ref} className={className}>
      {children}
    </div>
  )
}
