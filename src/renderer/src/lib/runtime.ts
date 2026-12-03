/**
 * Which host runs this renderer. The desktop exposes `window.api` through the Electron
 * preload; in a browser served by the headless server the web adapter installs it
 * (`web/install.ts`) and marks the page. Read once per render, never stored.
 */
let web = false

export function markWebApp(): void {
  web = true
}

/** Browser UI of the server version: no OS shell, no native dialogs, no drag & drop of paths. */
export const isWebApp = (): boolean => web

/** Tests only. */
export function resetRuntime(): void {
  web = false
}
