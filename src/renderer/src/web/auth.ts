import type { IpcResult } from '@shared/ipc-contract'
import { AUTH_LOGIN_PATH, AUTH_LOGOUT_PATH, AUTH_SESSION_PATH } from '@shared/web-api'
import { IpcCallError } from '@renderer/lib/ipc'

export type AuthStatus = 'unknown' | 'authenticated' | 'unauthenticated'

type Listener = (status: AuthStatus) => void

/**
 * Web session state outside React (`useSyncExternalStore`): checked once at boot, flipped to
 * `'unauthenticated'` on any 401 from the web adapter or volume browser, and updated by login/logout.
 */
export class AuthSessionStore {
  private status: AuthStatus = 'unknown'
  private readonly listeners = new Set<Listener>()
  private readonly fetchImpl: () => typeof fetch

  constructor(fetchImpl: () => typeof fetch = () => window.fetch.bind(window)) {
    this.fetchImpl = fetchImpl
  }

  current = (): AuthStatus => this.status

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  markUnauthenticated(): void {
    this.set('unauthenticated')
  }

  async check(): Promise<AuthStatus> {
    try {
      const res = await this.fetchImpl()(AUTH_SESSION_PATH)
      const body = (await res.json().catch(() => null)) as IpcResult<{
        authenticated: boolean
      }> | null
      const next: AuthStatus =
        body && body.ok && body.data.authenticated ? 'authenticated' : 'unauthenticated'
      this.set(next)
      return next
    } catch {
      this.set('unauthenticated')
      return 'unauthenticated'
    }
  }

  async login(token: string): Promise<void> {
    let res: Response
    try {
      res = await this.fetchImpl()(AUTH_LOGIN_PATH, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token })
      })
    } catch (err) {
      throw new IpcCallError(
        'SERVER_UNREACHABLE',
        err instanceof Error ? err.message : 'fetch failed'
      )
    }
    const body = (await res.json().catch(() => null)) as IpcResult<{
      authenticated: boolean
    }> | null
    if (!body) throw new IpcCallError('SERVER_UNREACHABLE', `HTTP ${res.status}`)
    if (!body.ok) throw new IpcCallError(body.error.code, body.error.message)
    this.set(body.data.authenticated ? 'authenticated' : 'unauthenticated')
  }

  async logout(): Promise<void> {
    await this.fetchImpl()(AUTH_LOGOUT_PATH, { method: 'POST' }).catch(() => undefined)
    this.set('unauthenticated')
  }

  /** Tests only. */
  reset(status: AuthStatus = 'unknown'): void {
    this.status = status
  }

  private set(next: AuthStatus): void {
    if (this.status === next) return
    this.status = next
    for (const l of this.listeners) l(next)
  }
}

export const authSession = new AuthSessionStore()
