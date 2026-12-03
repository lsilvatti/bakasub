import { describe, expect, it, vi } from 'vitest'
import { AuthSessionStore } from './auth'

describe('AuthSessionStore', () => {
  /** A fake server: `session` is what `GET /api/auth/session` answers right now. */
  function fakeServer(session: Record<string, unknown>): {
    fetch: ReturnType<typeof vi.fn>
    session: Record<string, unknown>
  } {
    const state = { session }
    const fetchMock = vi.fn(async (url: string) => {
      const data =
        url === '/api/auth/session'
          ? state.session
          : url === '/api/auth/setup'
            ? { ...state.session, authenticated: true, setupRequired: false, method: 'forms' }
            : { authenticated: url === '/api/auth/login' }
      return new Response(JSON.stringify({ ok: true, data }))
    })
    return {
      fetch: fetchMock,
      get session() {
        return state.session
      },
      set session(v) {
        state.session = v
      }
    }
  }

  const info = (o: Partial<Record<string, unknown>> = {}): Record<string, unknown> => ({
    authenticated: false,
    setupRequired: false,
    legacyTokenRequired: false,
    method: 'forms',
    ...o
  })

  it('checks the session, signs in, re-checks on 401 and signs out', async () => {
    const server = fakeServer(info())
    const store = new AuthSessionStore(() => server.fetch as unknown as typeof fetch)

    expect(store.current()).toBe('unknown')
    expect(await store.check()).toBe('unauthenticated')
    expect(store.currentMethod()).toBe('forms')

    await store.login('admin', 'secret')
    expect(store.current()).toBe('authenticated')

    store.markUnauthenticated()
    expect(store.current()).toBe('unauthenticated')
    await vi.waitFor(() => expect(server.fetch).toHaveBeenCalledTimes(3))

    await store.login('admin', 'secret')
    await store.logout()
    expect(store.current()).toBe('unauthenticated')
  })

  it('shows setup until it is done, then the app', async () => {
    const server = fakeServer(
      info({ setupRequired: true, legacyTokenRequired: true, method: null })
    )
    const store = new AuthSessionStore(() => server.fetch as unknown as typeof fetch)
    expect(await store.check()).toBe('setup')
    expect(store.legacyTokenRequired()).toBe(true)

    await store.setup({
      method: 'forms',
      required: 'enabled',
      username: 'admin',
      password: 'password123',
      legacyToken: 'old'
    })
    expect(store.current()).toBe('authenticated')
    expect(store.currentMethod()).toBe('forms')
  })

  it('tells subscribers when only the method changes', async () => {
    const server = fakeServer(info({ authenticated: true }))
    const store = new AuthSessionStore(() => server.fetch as unknown as typeof fetch)
    await store.check()
    const heard = vi.fn()
    store.subscribe(heard)
    server.session = info({ authenticated: true, method: 'none' })
    await store.check()
    expect(heard).toHaveBeenCalledWith('authenticated')
    expect(store.currentMethod()).toBe('none')
  })

  it('throws IpcCallError when login fails', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({ ok: false, error: { code: 'INVALID_CREDENTIALS', message: 'nope' } }),
        {
          status: 401
        }
      )
    )
    const store = new AuthSessionStore(() => fetchMock as unknown as typeof fetch)
    await expect(store.login('admin', 'bad')).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' })
  })
})
