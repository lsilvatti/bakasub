import { useLayoutEffect, useRef, type RefObject } from 'react'

/**
 * A wizard step opens at the top, with focus on its title: the page scrolls inside the app
 * shell, which would otherwise keep the position of the previous step. `ref` goes on the
 * element that names the step (`tabIndex={-1}`). The first render is left alone, so arriving
 * on the page does not move focus.
 */
export function useStepFocus<T extends HTMLElement>(step: string): RefObject<T | null> {
  const ref = useRef<T>(null)
  const shown = useRef(step)
  useLayoutEffect(() => {
    if (shown.current === step) return
    shown.current = step
    // Whichever ancestor scrolls: the hook does not depend on the shell's markup.
    for (let el = ref.current?.parentElement; el; el = el.parentElement) el.scrollTop = 0
    ref.current?.focus({ preventScroll: true })
  }, [step])
  return ref
}
