import { BrowserWindow } from 'electron'
import type { EventBus } from '../events/event-bus'

/** Electron adapter of the event bus: every event goes to every live window. */
export function forwardToRenderers(bus: EventBus): () => void {
  return bus.subscribe(({ channel, payload }) => {
    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) win.webContents.send(channel, payload)
    }
  })
}
