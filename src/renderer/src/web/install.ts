import { markWebApp } from '@renderer/lib/runtime'
import { authSession } from './auth'
import { pickBridge } from './pick-bridge'
import { streamStatus } from './stream-status'
import { createWebApi } from './web-api'

export function triggerBrowserDownload(filename: string, data: BlobPart, type: string): void {
  const blob = new Blob([data], { type })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.style.display = 'none'
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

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
    download: triggerBrowserDownload,
    onUnauthorized: () => authSession.markUnauthenticated(),
    onSignOut: (close) =>
      void authSession.subscribe((status) => {
        if (status === 'unauthenticated') close()
      }),
    onStreamStatus: (status) => streamStatus.set(status),
    onResync: () => streamStatus.resynced()
  })
  Object.defineProperty(window, 'api', { value: api, configurable: false, writable: false })
  markWebApp()
  // A file dropped outside a drop zone would make the browser open it and leave the app.
  for (const type of ['dragover', 'drop'] as const)
    window.addEventListener(type, (e) => e.preventDefault())
}
