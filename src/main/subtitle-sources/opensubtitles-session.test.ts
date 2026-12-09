import { describe, expect, it, vi } from 'vitest'
import { AppError } from '../errors'
import type { OpenSubtitlesAuth } from './opensubtitles-client'
import { OpenSubtitlesSession, type LoginStore } from './opensubtitles-session'

function setup(stored: string | null = null): {
  session: OpenSubtitlesSession
  login: ReturnType<typeof vi.fn>
  store: { value: string | null }
  loginStore: LoginStore
  secrets: string[]
} {
  const store = { value: stored }
  const secrets: string[] = []
  let n = 0
  const login = vi.fn(async (): Promise<OpenSubtitlesAuth> => ({ token: `token-${++n}` }))
  const loginStore: LoginStore = {
    get: async () => store.value,
    set: async (v) => void (store.value = v),
    delete: async () => void (store.value = null)
  }
  return {
    session: new OpenSubtitlesSession({
      client: { login },
      store: loginStore,
      onSecret: (s) => secrets.push(s)
    }),
    login,
    store,
    loginStore,
    secrets
  }
}

const CREDS = JSON.stringify({ username: 'u', password: 'hunter2-long' })
const authError = (): AppError => new AppError('OPENSUBTITLES_AUTH', 'rejected')

describe('OpenSubtitlesSession', () => {
  it('no account: calls anonymously and never logs in', async () => {
    const { session, login } = setup()
    const call = vi.fn(async (auth?: OpenSubtitlesAuth) => auth ?? 'anonymous')
    expect(await session.run(call)).toBe('anonymous')
    expect(login).not.toHaveBeenCalled()
    expect(await session.username()).toBeNull()
  })

  it('login stores the credentials only when accepted; password and token go to the redactor', async () => {
    const ok = setup()
    await ok.session.login('u', 'hunter2-long')
    expect(JSON.parse(ok.store.value!)).toEqual({ username: 'u', password: 'hunter2-long' })
    expect(ok.secrets).toEqual(['hunter2-long', 'token-1'])
    expect(await ok.session.username()).toBe('u')

    const bad = setup()
    bad.login.mockRejectedValueOnce(authError())
    await expect(bad.session.login('u', 'wrong-password')).rejects.toMatchObject({
      code: 'OPENSUBTITLES_AUTH'
    })
    expect(bad.store.value).toBeNull()
  })

  it('stored account: logs in once, even with concurrent calls, and reuses the token', async () => {
    const { session, login } = setup(CREDS)
    const seen = await Promise.all([
      session.run(async (a) => a?.token),
      session.run(async (a) => a?.token)
    ])
    expect(seen).toEqual(['token-1', 'token-1'])
    expect(await session.run(async (a) => a?.token)).toBe('token-1')
    expect(login).toHaveBeenCalledTimes(1)
  })

  it('rejected token: logs in again and retries once', async () => {
    const { session, login } = setup(CREDS)
    const call = vi
      .fn<(a?: OpenSubtitlesAuth) => Promise<string | undefined>>()
      .mockRejectedValueOnce(authError())
      .mockImplementation(async (a) => a?.token)
    expect(await session.run(call)).toBe('token-2')
    expect(login).toHaveBeenCalledTimes(2)
  })

  it('a second rejection propagates; a non-auth error does not log in again; anonymous does not retry', async () => {
    const a = setup(CREDS)
    await expect(a.session.run(async () => Promise.reject(authError()))).rejects.toMatchObject({
      code: 'OPENSUBTITLES_AUTH'
    })
    expect(a.login).toHaveBeenCalledTimes(2)

    const b = setup(CREDS)
    await expect(
      b.session.run(async () => Promise.reject(new AppError('NETWORK', 'down')))
    ).rejects.toMatchObject({ code: 'NETWORK' })
    expect(b.login).toHaveBeenCalledTimes(1)

    const c = setup()
    const call = vi.fn(async () => Promise.reject(authError()))
    await expect(c.session.run(call)).rejects.toMatchObject({ code: 'OPENSUBTITLES_AUTH' })
    expect(call).toHaveBeenCalledTimes(1)
  })

  it('logout clears credentials and token; corrupted credentials count as no account', async () => {
    const { session, store } = setup(CREDS)
    await session.run(async () => undefined)
    await session.logout()
    expect(store.value).toBeNull()
    expect(await session.run(async (a) => a ?? 'anonymous')).toBe('anonymous')

    const broken = setup('{not json')
    expect(await broken.session.username()).toBeNull()
    expect(await broken.session.run(async (a) => a ?? 'anonymous')).toBe('anonymous')
  })

  describe('optionalAuth: the saved account is optional for the call', () => {
    it.each([
      ['a rejected password', () => authError(), 'OPENSUBTITLES_AUTH'],
      [
        'a 503',
        () => new AppError('OPENSUBTITLES_UNAVAILABLE', 'down'),
        'OPENSUBTITLES_UNAVAILABLE'
      ],
      ['no network', () => new AppError('NETWORK', 'offline'), 'NETWORK']
    ])(
      '/login fails with %s: the call runs anonymously and the error is reported',
      async (_, error, code) => {
        const { session, login } = setup(CREDS)
        login.mockRejectedValueOnce(error())
        const failures: string[] = []
        const out = await session.run(async (a) => a?.token ?? 'anonymous', {
          optionalAuth: (e) => failures.push(e.code)
        })
        expect(out).toBe('anonymous')
        expect(failures).toEqual([code])
      }
    )

    it('without optionalAuth a failed /login still fails the call', async () => {
      const { session, login } = setup(CREDS)
      login.mockRejectedValueOnce(new AppError('OPENSUBTITLES_UNAVAILABLE', 'down'))
      const call = vi.fn(async () => 'never')
      await expect(session.run(call)).rejects.toMatchObject({ code: 'OPENSUBTITLES_UNAVAILABLE' })
      expect(call).not.toHaveBeenCalled()
    })

    it('a missing key, a cancellation or an unexpected error never fall back', async () => {
      for (const err of [
        new AppError('OPENSUBTITLES_KEY_MISSING', 'no key'),
        new AppError('CANCELLED', 'stop'),
        new TypeError('bug')
      ]) {
        const { session, login } = setup(CREDS)
        login.mockRejectedValueOnce(err)
        const onFail = vi.fn()
        const call = vi.fn(async () => 'never')
        await expect(session.run(call, { optionalAuth: onFail })).rejects.toBe(err)
        expect(call).not.toHaveBeenCalled()
        expect(onFail).not.toHaveBeenCalled()
      }
    })

    it('a token rejected mid-call whose re-login fails also falls back to anonymous', async () => {
      const { session, login } = setup(CREDS)
      await session.run(async () => undefined)
      login.mockRejectedValueOnce(authError())
      const seen: (string | undefined)[] = []
      const failures: string[] = []
      const out = await session.run(
        async (a) => {
          seen.push(a?.token)
          if (a) throw authError()
          return 'anonymous'
        },
        { optionalAuth: (e) => failures.push(e.code) }
      )
      expect(out).toBe('anonymous')
      expect(seen).toEqual(['token-1', undefined])
      expect(failures).toEqual(['OPENSUBTITLES_AUTH'])
    })
  })

  describe('shared re-login and caller signals', () => {
    function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
      let resolve!: (v: T) => void
      const promise = new Promise<T>((r) => (resolve = r))
      return { promise, resolve }
    }

    it('aborting the first caller does not cancel the re-login the others wait on', async () => {
      const { session, login } = setup(CREDS)
      const gate = deferred<OpenSubtitlesAuth>()
      let loginSignal: AbortSignal | undefined
      login.mockImplementationOnce((_u: string, _p: string, s?: AbortSignal) => {
        loginSignal = s
        return gate.promise
      })
      const first = new AbortController()
      const a = session.run(async (t) => t?.token, { signal: first.signal })
      const b = session.run(async (t) => t?.token, { signal: new AbortController().signal })
      await vi.waitFor(() => expect(login).toHaveBeenCalledTimes(1))
      first.abort()
      await expect(a).rejects.toMatchObject({ code: 'CANCELLED' })
      expect(loginSignal).toBeDefined()
      expect(loginSignal).not.toBe(first.signal)
      expect(loginSignal!.aborted).toBe(false)
      gate.resolve({ token: 'shared' })
      expect(await b).toBe('shared')
      expect(login).toHaveBeenCalledTimes(1)
    })

    it('the /login is aborted only when every waiting caller gave up', async () => {
      const { session, login } = setup(CREDS)
      let loginSignal!: AbortSignal
      login.mockImplementationOnce(
        (_u: string, _p: string, s: AbortSignal) =>
          new Promise<OpenSubtitlesAuth>((_, reject) => {
            loginSignal = s
            s.addEventListener('abort', () => reject(new AppError('CANCELLED', 'aborted')))
          })
      )
      const one = new AbortController()
      const two = new AbortController()
      const a = session.run(async (t) => t?.token, { signal: one.signal })
      const b = session.run(async (t) => t?.token, { signal: two.signal })
      await vi.waitFor(() => expect(loginSignal).toBeDefined())
      one.abort()
      expect(loginSignal.aborted).toBe(false)
      two.abort()
      expect(loginSignal.aborted).toBe(true)
      await expect(a).rejects.toMatchObject({ code: 'CANCELLED' })
      await expect(b).rejects.toMatchObject({ code: 'CANCELLED' })
      expect(await session.run(async (t) => t?.token)).toBe('token-1')
    })
  })

  describe('logout during an in-flight login', () => {
    function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void } {
      let resolve!: (v: T) => void
      const promise = new Promise<T>((r) => (resolve = r))
      return { promise, resolve }
    }

    it('re-login: the late token is discarded and the next call is anonymous', async () => {
      const { session, login } = setup(CREDS)
      const gate = deferred<OpenSubtitlesAuth>()
      login.mockImplementationOnce(() => gate.promise)
      const inFlight = session.run(async (a) => a?.token ?? 'anonymous')
      await vi.waitFor(() => expect(login).toHaveBeenCalledTimes(1))
      await session.logout()
      gate.resolve({ token: 'stale' })
      expect(await inFlight).toBe('anonymous')
      expect(await session.run(async (a) => a?.token ?? 'anonymous')).toBe('anonymous')
      expect(login).toHaveBeenCalledTimes(1)
    })

    it('explicit login: nothing is stored, no token is kept, and it is not reported as success', async () => {
      const { session, login, store } = setup()
      const gate = deferred<OpenSubtitlesAuth>()
      login.mockImplementationOnce(() => gate.promise)
      const inFlight = session.login('u', 'hunter2-long')
      await vi.waitFor(() => expect(login).toHaveBeenCalledTimes(1))
      await session.logout()
      gate.resolve({ token: 'stale' })
      await expect(inFlight).rejects.toMatchObject({ code: 'CANCELLED' })
      expect(store.value).toBeNull()
      expect(await session.run(async (a) => a?.token ?? 'anonymous')).toBe('anonymous')
    })

    it('logout while the vault is writing: the delete runs after the write and wins', async () => {
      const { session, store, loginStore } = setup()
      const gate = deferred<void>()
      const set = loginStore.set
      let writing = false
      loginStore.set = async (v) => {
        writing = true
        await gate.promise
        await set(v)
      }
      const inFlight = session.login('u', 'hunter2-long')
      await vi.waitFor(() => expect(writing).toBe(true))
      const out = session.logout()
      gate.resolve()
      await out
      await expect(inFlight).rejects.toMatchObject({ code: 'CANCELLED' })
      expect(store.value).toBeNull()
      expect(await session.run(async (a) => a?.token ?? 'anonymous')).toBe('anonymous')
    })

    it('a newer login supersedes an older one', async () => {
      const { session, login, store } = setup()
      const gate = deferred<OpenSubtitlesAuth>()
      login.mockImplementationOnce(() => gate.promise)
      const first = session.login('old', 'hunter2-long')
      await vi.waitFor(() => expect(login).toHaveBeenCalledTimes(1))
      await session.login('new', 'other-password')
      gate.resolve({ token: 'stale' })
      await expect(first).rejects.toMatchObject({ code: 'CANCELLED' })
      expect(JSON.parse(store.value!)).toMatchObject({ username: 'new' })
      expect(await session.run(async (a) => a?.token)).toBe('token-1')
    })
  })
})
