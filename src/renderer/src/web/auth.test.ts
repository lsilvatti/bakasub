import { describe, expect, it, vi } from 'vitest'
import { AuthSessionStore } from './auth'

describe('AuthSessionStore', () => {
  it('checks session, logs in, handles 401 and logs out', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, data: { authenticated: false } }))
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, data: { authenticated: true } }))
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, data: { authenticated: true } }))
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: true, data: { authenticated: false } }))
      )
    const store = new AuthSessionStore(() => fetchMock as unknown as typeof fetch)

    expect(store.current()).toBe('unknown')
    expect(await store.check()).toBe('unauthenticated')
    expect(store.current()).toBe('unauthenticated')

    await store.login('secret')
    expect(store.current()).toBe('authenticated')

    store.markUnauthenticated()
    expect(store.current()).toBe('unauthenticated')

    await store.login('secret')
    expect(store.current()).toBe('authenticated')

    await store.logout()
    expect(store.current()).toBe('unauthenticated')
  })

  it('throws IpcCallError when login fails', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({ ok: false, error: { code: 'UNAUTHORIZED', message: 'nope' } }),
        {
          status: 401
        }
      )
    )
    const store = new AuthSessionStore(() => fetchMock as unknown as typeof fetch)
    await expect(store.login('bad')).rejects.toMatchObject({ code: 'UNAUTHORIZED' })
  })
})
