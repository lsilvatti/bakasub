import { flushSync } from 'react-dom'

/**
 * Motion helpers (docs/ui-guidelines.md, Motion). The durations mirror the tokens in
 * `styles/main.css`; keep both in step.
 */
export const DURATION = { micro: 120, base: 180, screen: 260 } as const
export const EASE_OUT_SOFT = 'cubic-bezier(0.2, 0, 0, 1)'

/**
 * Whether script-driven motion may run: the system does not ask to reduce motion and the
 * environment animates at all (jsdom has neither `matchMedia` nor `Element.animate`, so tests
 * take the instant path).
 */
export function motionAllowed(): boolean {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return false
  if (typeof Element.prototype.animate !== 'function') return false
  return !window.matchMedia('(prefers-reduced-motion: reduce)').matches
}

const typesSupported = (): boolean =>
  typeof CSS !== 'undefined' && !!CSS.supports?.('selector(:active-view-transition-type(a))')

/**
 * Runs a React state update inside a View Transition, so the CSS for `types` animates between
 * the old and the new screen. Without support (jsdom, older engines) or with reduced motion it
 * just runs `update`.
 */
export function withViewTransition(update: () => void, types: string[] = []): void {
  if (typeof document === 'undefined' || !document.startViewTransition || !motionAllowed()) {
    update()
    return
  }
  // The DOM must change inside the callback: React would otherwise commit after the capture.
  const run = (): void => flushSync(update)
  if (types.length && typesSupported()) document.startViewTransition({ update: run, types })
  else document.startViewTransition(run)
}

/** `step-forward` or `step-back`, from the positions of the current and the target step. */
export function stepDirection(from: number, to: number): 'step-forward' | 'step-back' {
  return to < from ? 'step-back' : 'step-forward'
}
