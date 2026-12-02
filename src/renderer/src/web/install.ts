import { markWebApp } from '@renderer/lib/runtime'
import { authSession } from './auth'
import { pickBridge } from './pick-bridge'
import { createWebApi } from './web-api'

/**
 * Runs before the app renders. Inside Electron the preload already exposed `window.api` and
 * nothing happens; in a browser (the server version) the web adapter takes its place.
 */
export function installWebApiIfNeeded(): void {
  if ('api' in window && window.api) return
  const api = createWebApi({
    fetch: (input, init) => window.fetch(input, init),
    eventSource: (url) => new EventSource(url),
    pick: (request) => pickBridge.request(request),
    openWindow: (url) => void window.open(url, '_blank', 'noopener,noreferrer'),
    onUnauthorized: () => authSession.markUnauthenticated(),
    onSignOut: (close) =>
      void authSession.subscribe((status) => {
        if (status === 'unauthenticated') close()
      })
  })
  Object.defineProperty(window, 'api', { value: api, configurable: false, writable: false })
  markWebApp()
  // A file dropped outside a drop zone would make the browser open it and leave the app.
  for (const type of ['dragover', 'drop'] as const)
    window.addEventListener(type, (e) => e.preventDefault())
}
