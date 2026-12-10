import type { NavigationTarget } from '../../shared/ipc-contract'

/** Category with its own Settings toggle (`notifications.<kind>`), gated by the global toggle. */
export type NotificationKind = 'job' | 'batch' | 'update'

export interface NotificationRequest {
  kind: NotificationKind
  title: string
  body: string
  /** Navigation target opened when the notification is clicked. */
  target: NavigationTarget
}

/** Platform notification instance (subset of `electron.Notification`). */
export interface NativeNotificationLike {
  on(event: 'click' | 'close' | 'failed', listener: (...args: unknown[]) => void): unknown
  show(): void
}

/** Main window port used by the service (Electron wiring lives in `create-notifications.ts`). */
export interface MainWindowPort {
  /** Visible, not minimized, and OS-focused. Returns `false` if no window exists. */
  isFocused(): boolean
  /** Restores/shows/focuses (or recreates) the window and dispatches `app:navigate` to the renderer. */
  reveal(target: NavigationTarget): void
}

export interface NotificationServiceDeps {
  /** `Notification.isSupported()`. */
  isSupported: () => boolean
  create: (n: { title: string; body: string }) => NativeNotificationLike
  window: MainWindowPort
  /** `notifications.enabled` && `notifications.<kind>`. */
  enabled: (kind: NotificationKind) => Promise<boolean>
  log: { warn(...a: unknown[]): void; debug?(...a: unknown[]): void }
}

/**
 * Native OS notifications emitted from Main (independent of renderer lifecycle). Shown only when
 * the window is unfocused, including errors (when focused, the UI already surfaces the event).
 * Never throws: platform failures are logged and return `false` without affecting jobs or the app.
 */
export class NotificationService {
  /**
   * Holds references until `click`/`close` so GC does not collect the notification and drop clicks
   * (known Electron behavior on Windows/Linux).
   */
  private readonly live = new Set<NativeNotificationLike>()

  constructor(private readonly d: NotificationServiceDeps) {}

  isSupported(): boolean {
    try {
      return this.d.isSupported()
    } catch {
      return false
    }
  }

  /** Returns `true` if the notification was shown. */
  async notify(req: NotificationRequest): Promise<boolean> {
    try {
      if (this.d.window.isFocused()) return false
      if (!(await this.d.enabled(req.kind))) return false
      if (!this.isSupported()) return false
      const n = this.d.create({ title: req.title, body: req.body })
      this.live.add(n)
      const release = (): void => {
        this.live.delete(n)
      }
      n.on('click', () => {
        release()
        try {
          this.d.window.reveal(req.target)
        } catch (err) {
          this.d.log.warn('notification click failed', err)
        }
      })
      n.on('close', release)
      n.on('failed', (...args: unknown[]) => {
        release()
        this.d.log.warn('native notification failed', args[1] ?? args[0])
      })
      n.show()
      return true
    } catch (err) {
      this.d.log.warn(`notification (${req.kind}) not shown`, err)
      return false
    }
  }

  /** Count of active notifications awaiting interaction (tests/diagnostics). */
  get pending(): number {
    return this.live.size
  }
}
