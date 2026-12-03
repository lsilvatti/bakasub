import type { IpcResult } from '@shared/ipc-contract'
import {
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
  AUTH_SESSION_PATH,
  AUTH_SETUP_PATH,
  type AuthMethod,
  type AuthSessionInfo,
  type AuthSetupInput
} from '@shared/web-api'
import { IpcCallError } from '@renderer/lib/ipc'

/** `setup` = nobody chose how to sign in yet: the setup screen replaces the app. */
export type AuthStatus = 'unknown' | 'authenticated' | 'unauthenticated' | 'setup'

type Listener = (status: AuthStatus) => void

/**
 * Web session state outside React (`useSyncExternalStore`): checked once at boot, re-checked on
 * any 401 from the web adapter or volume browser, and updated by setup, login and logout.
 */
export class AuthSessionStore {
  private status: AuthStatus = 'unknown'
  private method: AuthMethod | null = null
  private legacyToken = false
  private checking: Promise<AuthStatus> | null = null
  private readonly listeners = new Set<Listener>()
  private readonly fetchImpl: () => typeof fetch

  constructor(fetchImpl: () => typeof fetch = () => window.fetch.bind(window)) {
    this.fetchImpl = fetchImpl
  }

  current = (): AuthStatus => this.status

  /** `forms` = there is a sign-in to leave; `none` = the UI is open to everyone. */
  currentMethod = (): AuthMethod | null => this.method

  /** Setup must be confirmed with the access token of the previous version. */
  legacyTokenRequired = (): boolean => this.legacyToken

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  /** A request got 401: leave the app now, then find out whether to show sign-in or setup. */
  markUnauthenticated(): void {
    this.set('unauthenticated')
    void this.check()
  }

  check(): Promise<AuthStatus> {
    this.checking ??= this.fetchSession().finally(() => {
      this.checking = null
    })
    return this.checking
  }

  async login(username: string, password: string): Promise<void> {
    await this.post(AUTH_LOGIN_PATH, { username, password })
    this.set('authenticated')
  }

  async setup(input: AuthSetupInput): Promise<void> {
    this.apply(await this.post<AuthSessionInfo>(AUTH_SETUP_PATH, input))
  }

  async logout(): Promise<void> {
    await this.fetchImpl()(AUTH_LOGOUT_PATH, { method: 'POST' }).catch(() => undefined)
    this.set('unauthenticated')
  }

  /** Tests only. */
  reset(status: AuthStatus = 'unknown', method: AuthMethod | null = null): void {
    this.status = status
    this.method = method
    this.legacyToken = false
  }

  private async fetchSession(): Promise<AuthStatus> {
    try {
      const res = await this.fetchImpl()(AUTH_SESSION_PATH, { cache: 'no-store' })
      const body = (await res.json().catch(() => null)) as IpcResult<AuthSessionInfo> | null
      if (body && body.ok) this.apply(body.data)
      else this.set('unauthenticated')
    } catch {
      this.set('unauthenticated')
    }
    return this.status
  }

  private apply(info: AuthSessionInfo): void {
    const methodChanged = this.method !== info.method
    this.method = info.method
    this.legacyToken = info.legacyTokenRequired
    const next = info.setupRequired
      ? 'setup'
      : info.authenticated
        ? 'authenticated'
        : 'unauthenticated'
    // The method alone changed (Settings): subscribers reading it must still hear about it.
    if (next === this.status && methodChanged) for (const l of this.listeners) l(next)
    else this.set(next)
  }

  private async post<T>(path: string, payload: unknown): Promise<T> {
    let res: Response
    try {
      res = await this.fetchImpl()(path, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload)
      })
    } catch (err) {
      throw new IpcCallError(
        'SERVER_UNREACHABLE',
        err instanceof Error ? err.message : 'fetch failed'
      )
    }
    const body = (await res.json().catch(() => null)) as IpcResult<T> | null
    if (!body) throw new IpcCallError('SERVER_UNREACHABLE', `HTTP ${res.status}`)
    if (!body.ok) throw new IpcCallError(body.error.code, body.error.message)
    return body.data
  }

  private set(next: AuthStatus): void {
    if (this.status === next) return
    this.status = next
    for (const l of this.listeners) l(next)
  }
}

export const authSession = new AuthSessionStore()
