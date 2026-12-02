import { useEffect, useState } from 'react'
import { DURATION, motionAllowed } from '@renderer/lib/motion'
import { cn } from '@renderer/lib/utils'

/**
 * The panel of a disclosure: mounted while open, its height eases from and to `auto`
 * (`collapse-panel` in `styles/main.css`). On close it plays the exit, then unmounts, so the
 * content behaves as before (nothing hidden stays in the DOM). Instant without motion.
 * `className` styles the inner box: padding on the animated box would survive `height: 0`.
 */
export function Collapse({
  open,
  id,
  className,
  children
}: {
  open: boolean
  id?: string
  className?: string
  children: React.ReactNode
}): React.JSX.Element | null {
  const [mounted, setMounted] = useState(open)
  if (open && !mounted) setMounted(true)
  const leaving = mounted && !open
  if (leaving && !motionAllowed()) setMounted(false)

  useEffect(() => {
    if (!leaving) return
    const t = setTimeout(() => setMounted(false), DURATION.micro)
    return () => clearTimeout(t)
  }, [leaving])

  if (!mounted) return null
  return (
    <div id={id} data-state={open ? 'open' : 'closed'} inert={leaving} className="collapse-panel">
      <div className={cn(className)}>{children}</div>
    </div>
  )
}
