import { createContext, use, useEffect } from 'react'

/**
 * The shell owns the artwork layer, outside the scrolling area: it then reaches the status bar
 * and the right edge (the scrollbar gutter included) on every screen.
 */
export const SetBackdrop = createContext<((url: string | undefined) => void) | null>(null)

/** Shows `url` as the artwork behind the current screen; clears it when the screen goes away. */
export function usePageBackdrop(url: string | undefined): void {
  const set = use(SetBackdrop)
  useEffect(() => {
    set?.(url)
    return () => set?.(undefined)
  }, [set, url])
}
