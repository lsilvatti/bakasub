import { BrowserWindow, Notification } from 'electron'
import type { NavigationTarget } from '../../shared/ipc-contract'
// Same PNG as the window (nativeImage does not support SVG). Only Linux uses the payload icon;
// Windows and macOS show the app icon (Windows via AppUserModelId = electron-builder `appId`).
import icon from '../../../resources/icon.png?asset'
import { NotificationService, type MainWindowPort } from './notification.service'
import type { NotificationKind } from './notification.service'

export interface NotificationsOptions {
  /** Current main window, or `null` if none exists (e.g., macOS with all windows closed). */
  mainWindow: () => BrowserWindow | null
  /** Recreates the window (macOS when no windows are open). */
  createWindow: () => BrowserWindow
  setting: (key: 'notifications.enabled' | `notifications.${NotificationKind}`) => Promise<boolean>
  log: { warn(...a: unknown[]): void }
}

/** Wires `NotificationService` to Electron. Imported only by the composition root. */
export function createNotificationService(o: NotificationsOptions): NotificationService {
  const alive = (): BrowserWindow | null => {
    const w = o.mainWindow()
    return w && !w.isDestroyed() ? w : null
  }
  const window: MainWindowPort = {
    isFocused: () => {
      const w = alive()
      return !!w && w.isVisible() && !w.isMinimized() && w.isFocused()
    },
    reveal: (target: NavigationTarget) => {
      let w = alive()
      const fresh = !w
      w ??= o.createWindow()
      if (w.isMinimized()) w.restore()
      w.show()
      w.focus()
      const send = (): void => {
        if (!w.isDestroyed()) w.webContents.send('app:navigate', target)
      }
      // Newly created window: renderer only listens after finishing load.
      if (fresh || w.webContents.isLoading()) w.webContents.once('did-finish-load', send)
      else send()
    }
  }
  return new NotificationService({
    isSupported: () => Notification.isSupported(),
    create: ({ title, body }) =>
      new Notification({
        title,
        body,
        silent: false,
        ...(process.platform === 'linux' ? { icon } : {})
      }),
    window,
    enabled: async (kind) =>
      (await o.setting('notifications.enabled')) && (await o.setting(`notifications.${kind}`)),
    log: o.log
  })
}
