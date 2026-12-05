import { useSyncExternalStore } from 'react'
import { Toaster as Sonner } from 'sonner'

const NARROW_QUERY = '(max-width: 639px)'

function subscribeNarrow(onChange: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
  const mql = window.matchMedia(NARROW_QUERY)
  mql.addEventListener('change', onChange)
  return () => mql.removeEventListener('change', onChange)
}

function getNarrowSnapshot(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  return window.matchMedia(NARROW_QUERY).matches
}

/**
 * One per app (root). Show toasts with `toast` from `sonner`.
 * On narrow viewports, toasts move to top-center so they never cover bottom CTAs or the status bar.
 */
export function Toaster(): React.JSX.Element {
  const narrow = useSyncExternalStore(subscribeNarrow, getNarrowSnapshot, () => false)
  return (
    <Sonner
      theme="dark"
      position={narrow ? 'top-center' : 'bottom-right'}
      offset={
        narrow
          ? { top: 'calc(0.75rem + env(safe-area-inset-top, 0px))', left: '1rem', right: '1rem' }
          : { bottom: 'calc(2.5rem + env(safe-area-inset-bottom, 0px))' }
      }
      mobileOffset={{
        top: 'calc(0.75rem + env(safe-area-inset-top, 0px))',
        bottom: 'calc(2.5rem + env(safe-area-inset-bottom, 0px))',
        left: '1rem',
        right: '1rem'
      }}
      toastOptions={{
        classNames: {
          toast: '!bg-popover !text-popover-foreground !border-border !max-w-[calc(100vw-2rem)]',
          description: '!text-muted-foreground'
        }
      }}
    />
  )
}
