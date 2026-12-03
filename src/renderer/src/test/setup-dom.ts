/**
 * jsdom gaps that Radix/cmdk touch. Loaded for every test file; does nothing in the Node
 * environment (Main tests).
 */
if (typeof window !== 'undefined') {
  if (!('ResizeObserver' in window)) {
    class ResizeObserverStub {
      observe(): void {
        // jsdom has no layout: nothing to observe.
      }
      unobserve(): void {
        // jsdom has no layout: nothing to observe.
      }
      disconnect(): void {
        // jsdom has no layout: nothing to observe.
      }
    }
    Object.assign(window, { ResizeObserver: ResizeObserverStub })
    Object.assign(globalThis, { ResizeObserver: ResizeObserverStub })
  }
  Element.prototype.scrollIntoView ??= function scrollIntoView(): void {
    // jsdom has no layout: nothing to observe.
  }
  Element.prototype.hasPointerCapture ??= (): boolean => false
  Element.prototype.releasePointerCapture ??= (): void => undefined

  // Screens are `React.lazy`: the first `findBy*` of a file waits for the whole page tree to be
  // transformed and imported (~0.5–1s on an idle machine). The default 1s wait fails as soon as
  // the CPU is busy (full suite, two runs at once, CI), so give async queries more room.
  const { configure } = await import('@testing-library/react')
  configure({ asyncUtilTimeout: 5000 })
}

// Screens keep their state across unmounts (`usePageState`): every test starts clean.
import { afterEach } from 'vitest'
import { resetPageState } from '@renderer/lib/page-state'
afterEach(() => resetPageState())
