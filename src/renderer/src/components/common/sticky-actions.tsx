import { cn } from '@renderer/lib/utils'

/**
 * Action row pinned to the bottom of the scrolling area, so the primary action stays in view on a
 * tall form. It sits at the end of a `p-5` card and bleeds to its edges.
 */
export function StickyActions({
  className,
  children
}: {
  className?: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <div
      className={cn(
        'sticky bottom-0 z-10 -mx-5 -mb-5 flex items-center justify-end gap-2 rounded-b-md border-t bg-card px-5 py-3',
        className
      )}
    >
      {children}
    </div>
  )
}
