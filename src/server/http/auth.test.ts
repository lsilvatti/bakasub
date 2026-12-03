import type { FastifyInstance } from 'fastify'
import { describe, expect, it, vi } from 'vitest'
import { createEventBus } from '../../main/events/event-bus'
import { OperationRegistry } from '../../main/operations'
import { defineOperation } from '../../main/operations/operation'
import { headlessFilePicker } from '../platform/headless-ports'
import {
  AuthRateLimiter,
  timingSafeEqualText,
  type AuthAccess,
  type LegacyAccessToken
} from './auth'
import { memoryAccess } from './auth-test-support'
import { createHttpServer } from './create-http-server'
import { isLocalAddress } from './local-address'
import { SignedSessions } from './session-token'

const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
/** `inject` comes from 127.0.0.1 by default, a local address. */
const REMOTE = '203.0.113.7'
const CREDENTIALS = { username: 'admin', password: 'password123' }

function buildServer(
  opts: {
    access?: AuthAccess
    legacyToken?: LegacyAccessToken
    readKey?: string | null
    now?: () => number
    loginRateLimit?: { maxAttempts: number; windowMs: number }
  } = {}
): FastifyInstance {
  const operations = new OperationRegistry([defineOperation('jobs:list', { handle: () => [] })])
  return createHttpServer({
    operations,
    events: createEventBus(),
    version: '1.0.0',
    log,
    context: () => ({ files: headlessFilePicker }),
    auth: {
      access: opts.access ?? memoryAccess(),
      legacyToken: opts.legacyToken,
      getReadApiKey: async () =>
        opts.readKey === undefined ? 'bsk_read_only_1234567890' : opts.readKey,
      now: opts.now,
      loginRateLimit: opts.loginRateLimit
    },
    routes: async (app) => {
      app.get('/api/readonly/stats', { config: { auth: 'readonly' } }, () => ({
        ok: true,
        data: { queue: 0 }
      }))
    }
  })
}

function sessionCookieFrom(res: { headers: Record<string, unknown> }): string {
  const raw = res.headers['set-cookie']
  const list = Array.isArray(raw) ? raw : raw ? [String(raw)] : []
  const cookie = list[0]
  return cookie.split(';')[0]
}

describe('timingSafeEqualText', () => {
  it('matches equal strings and rejects different lengths or contents', () => {
    expect(timingSafeEqualText('secret-1', 'secret-1')).toBe(true)
    expect(timingSafeEqualText('secret-1', 'secret-2')).toBe(false)
    expect(timingSafeEqualText('secret-1', 'secret-123')).toBe(false)
    expect(timingSafeEqualText('', '')).toBe(true)
  })
})

describe('SignedSessions, AuthRateLimiter and local addresses', () => {
  it('expires, revokes and drops every session when the credentials change', () => {
    let time = 1_000
    let stamp = 'a'
    const sessions = new SignedSessions(
      { secret: () => 's'.repeat(32), stamp: () => stamp },
      { ttlMs: 5_000, now: () => time }
    )
    const sid = sessions.issue()
    expect(sessions.verify(sid)).toBe(true)
    expect(sessions.verify(`${sid.slice(0, -2)}xx`)).toBe(false)
    expect(sessions.verify('v1.zzzz.nonce')).toBe(false)
    time = 6_000
    expect(sessions.verify(sid)).toBe(false)

    const other = sessions.issue()
    sessions.revoke(other)
    expect(sessions.verify(other)).toBe(false)

    const third = sessions.issue()
    stamp = 'b'
    expect(sessions.verify(third)).toBe(false)
  })

  it('treats loopback, private and link-local addresses as local', () => {
    for (const ip of [
      '127.0.0.1',
      '10.1.2.3',
      '172.20.0.1',
      '192.168.1.10',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:192.168.0.2'
    ])
      expect(isLocalAddress(ip), ip).toBe(true)
    for (const ip of [
      '203.0.113.7',
      '172.32.0.1',
      '100.64.0.1',
      '2001:db8::1',
      '::ffff:8.8.8.8',
      'nope',
      undefined
    ])
      expect(isLocalAddress(ip), String(ip)).toBe(false)
  })

  it('rate-limits after maxAttempts and recovers after windowMs', () => {
    let time = 1_000
    const limiter = new AuthRateLimiter({ maxAttempts: 3, windowMs: 10_000, now: () => time })
    expect(limiter.retryAfterSeconds('1.2.3.4')).toBeNull()
    limiter.recordFailure('1.2.3.4')
    limiter.recordFailure('1.2.3.4')
    expect(limiter.retryAfterSeconds('1.2.3.4')).toBeNull()
    limiter.recordFailure('1.2.3.4')
    expect(limiter.retryAfterSeconds('1.2.3.4')).toBe(10)
    time = 11_001
    expect(limiter.retryAfterSeconds('1.2.3.4')).toBeNull()
  })
})

describe('HTTP authentication, API keys, rate limit and Origin', () => {
  it('rejects unauthenticated requests with 401 while keeping /healthz and /api/auth/session public', async () => {
    const app = buildServer()
    expect((await app.inject({ method: 'GET', url: '/healthz' })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: '/api/auth/session' })).json()).toEqual({
      ok: true,
      data: {
        authenticated: false,
        setupRequired: false,
        legacyTokenRequired: false,
        method: 'forms'
      }
    })

    for (const req of [
      { method: 'POST' as const, url: '/api/invoke/jobs:list' },
      { method: 'GET' as const, url: '/api/events' },
      { method: 'GET' as const, url: '/api/fs/list' },
      { method: 'GET' as const, url: '/artwork/tmdb/w92/a.jpg' },
      { method: 'GET' as const, url: '/api/readonly/stats' }
    ]) {
      const res = await app.inject(req)
      expect(res.statusCode, `${req.method} ${req.url}`).toBe(401)
      expect(res.json()).toMatchObject({ ok: false, error: { code: 'UNAUTHORIZED' } })
    }
    await app.close()
  })

  it('rejects invalid API keys with 401 and read-only keys on UI routes with 403', async () => {
    const app = buildServer({ readKey: 'bsk_valid_read_key_1234' })

    const badX = await app.inject({
      method: 'POST',
      url: '/api/invoke/jobs:list',
      headers: { 'x-api-key': 'bsk_wrong_key' }
    })
    expect(badX.statusCode).toBe(401)

    const badBearer = await app.inject({
      method: 'GET',
      url: '/api/readonly/stats',
      headers: { authorization: 'Bearer bsk_wrong_key' }
    })
    expect(badBearer.statusCode).toBe(401)

    const uiWithKey = await app.inject({
      method: 'POST',
      url: '/api/invoke/jobs:list',
      headers: { 'x-api-key': 'bsk_valid_read_key_1234' }
    })
    expect(uiWithKey.statusCode).toBe(403)
    expect(uiWithKey.json()).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })

    const uiWithBearer = await app.inject({
      method: 'GET',
      url: '/api/events',
      headers: { authorization: 'Bearer bsk_valid_read_key_1234' }
    })
    expect(uiWithBearer.statusCode).toBe(403)

    const roWithKey = await app.inject({
      method: 'GET',
      url: '/api/readonly/stats',
      headers: { 'x-api-key': 'bsk_valid_read_key_1234' }
    })
    expect(roWithKey.statusCode).toBe(200)

    const roWithBearer = await app.inject({
      method: 'GET',
      url: '/api/readonly/stats',
      headers: { authorization: 'Bearer bsk_valid_read_key_1234' }
    })
    expect(roWithBearer.statusCode).toBe(200)

    await app.close()
  })

  it('creates an httpOnly SameSite cookie on login and revokes it on logout', async () => {
    const app = buildServer()

    const wrong = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { username: 'admin', password: 'nope' }
    })
    expect(wrong.statusCode).toBe(401)
    expect(wrong.json()).toMatchObject({ ok: false, error: { code: 'INVALID_CREDENTIALS' } })

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: CREDENTIALS
    })
    expect(login.statusCode).toBe(200)
    const setCookie = String(login.headers['set-cookie'])
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('SameSite=Lax')
    expect(setCookie).toContain('Path=/')

    const cookie = sessionCookieFrom(login)
    expect(
      (await app.inject({ method: 'GET', url: '/api/auth/session', headers: { cookie } })).json()
    ).toMatchObject({ ok: true, data: { authenticated: true } })

    const invoke = await app.inject({
      method: 'POST',
      url: '/api/invoke/jobs:list',
      headers: { cookie }
    })
    expect(invoke.statusCode).toBe(200)
    expect(invoke.json()).toEqual({ ok: true, data: [] })

    const logout = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie }
    })
    expect(logout.statusCode).toBe(200)
    expect(String(logout.headers['set-cookie'])).toContain('Max-Age=0')

    const afterLogout = await app.inject({
      method: 'POST',
      url: '/api/invoke/jobs:list',
      headers: { cookie }
    })
    expect(afterLogout.statusCode).toBe(401)

    await app.close()
  })

  it('rate-limits brute-force login attempts with 429', async () => {
    const app = buildServer({
      loginRateLimit: { maxAttempts: 2, windowMs: 60_000 }
    })
    for (let i = 0; i < 2; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { username: 'admin', password: 'wrong' }
      })
      expect(res.statusCode).toBe(401)
    }
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: CREDENTIALS
    })
    expect(blocked.statusCode).toBe(429)
    expect(blocked.headers['retry-after']).toBeDefined()
    expect(blocked.json()).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } })
    await app.close()
  })

  it('accepts only same-origin browser requests and sends no CORS headers', async () => {
    const app = buildServer()
    const login = (origin: string): Promise<Awaited<ReturnType<FastifyInstance['inject']>>> =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        headers: { host: '127.0.0.1:8080', origin },
        payload: CREDENTIALS
      })

    const evil = await login('https://evil.example')
    expect(evil.statusCode).toBe(403)
    expect(evil.headers['access-control-allow-origin']).toBeUndefined()
    expect((await login('null')).statusCode).toBe(403)

    const sameOrigin = await login('http://127.0.0.1:8080')
    expect(sameOrigin.statusCode).toBe(200)
    expect(sameOrigin.headers['access-control-allow-origin']).toBeUndefined()

    const preflight = await app.inject({
      method: 'OPTIONS',
      url: '/api/readonly/stats',
      headers: { host: '127.0.0.1:8080', origin: 'https://dash.example' }
    })
    expect(preflight.statusCode).toBe(403)
    expect(preflight.headers['access-control-allow-origin']).toBeUndefined()

    await app.close()
  })
})

async function signIn(app: FastifyInstance, body = CREDENTIALS): Promise<string> {
  const res = await app.inject({ method: 'POST', url: '/api/auth/login', payload: body })
  expect(res.statusCode).toBe(200)
  return sessionCookieFrom(res)
}

const sessionOf = (
  app: FastifyInstance,
  cookie?: string,
  remoteAddress = REMOTE
): Promise<Record<string, unknown>> =>
  app
    .inject({
      method: 'GET',
      url: '/api/auth/session',
      remoteAddress,
      headers: cookie ? { cookie } : {}
    })
    .then((r) => r.json().data)

describe('first access setup', () => {
  it('blocks the UI until setup, then opens it with method none', async () => {
    const app = buildServer({ access: memoryAccess(null) })
    expect(await sessionOf(app)).toEqual({
      authenticated: false,
      setupRequired: true,
      legacyTokenRequired: false,
      method: null
    })
    expect((await app.inject({ method: 'POST', url: '/api/invoke/jobs:list' })).statusCode).toBe(
      401
    )
    expect(
      (await app.inject({ method: 'POST', url: '/api/auth/login', payload: CREDENTIALS }))
        .statusCode
    ).toBe(409)

    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      remoteAddress: REMOTE,
      payload: { method: 'none' }
    })
    expect(setup.statusCode).toBe(200)
    expect(setup.headers['set-cookie']).toBeUndefined()
    expect(
      (await app.inject({ method: 'POST', url: '/api/invoke/jobs:list', remoteAddress: REMOTE }))
        .statusCode
    ).toBe(200)

    const again = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { method: 'none' }
    })
    expect(again.statusCode).toBe(409)
    expect(again.json()).toMatchObject({ error: { code: 'SETUP_DONE' } })
    await app.close()
  })

  it('creates the user with method forms and signs this browser in', async () => {
    const access = memoryAccess(null)
    const app = buildServer({ access })
    const missing = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { method: 'forms', username: 'admin' }
    })
    expect(missing.statusCode).toBe(400)
    const short = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { method: 'forms', username: 'admin', password: 'short' }
    })
    expect(short.statusCode).toBe(400)

    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      remoteAddress: REMOTE,
      payload: { method: 'forms', ...CREDENTIALS }
    })
    expect(setup.statusCode).toBe(200)
    expect(setup.json().data).toMatchObject({
      authenticated: true,
      setupRequired: false,
      method: 'forms'
    })
    expect(await sessionOf(app, sessionCookieFrom(setup))).toMatchObject({ authenticated: true })
    expect(await sessionOf(app)).toMatchObject({ authenticated: false })
    expect(await access.verify('admin', 'password123')).toBe(true)
    await app.close()
  })

  it('asks for the previous access token after an upgrade and forgets it afterwards', async () => {
    let token: string | null = 'old-access-token'
    const consume = vi.fn(async () => void (token = null))
    const app = buildServer({
      access: memoryAccess(null),
      legacyToken: { current: () => token, consume },
      loginRateLimit: { maxAttempts: 2, windowMs: 60_000 }
    })
    expect(await sessionOf(app)).toMatchObject({ setupRequired: true, legacyTokenRequired: true })

    const wrong = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { method: 'none', legacyToken: 'guess' }
    })
    expect(wrong.statusCode).toBe(401)
    expect(wrong.json()).toMatchObject({ error: { code: 'INVALID_TOKEN' } })
    const none = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { method: 'none' }
    })
    expect(none.statusCode).toBe(401)
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { method: 'none', legacyToken: 'old-access-token' }
    })
    expect(blocked.statusCode).toBe(429)
    await app.close()

    token = 'old-access-token'
    const fresh = buildServer({
      access: memoryAccess(null),
      legacyToken: { current: () => token, consume }
    })
    const ok = await fresh.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { method: 'forms', ...CREDENTIALS, legacyToken: ' old-access-token ' }
    })
    expect(ok.statusCode).toBe(200)
    expect(consume).toHaveBeenCalledOnce()
    expect(await sessionOf(fresh)).toMatchObject({ legacyTokenRequired: false })
    await fresh.close()
  })
})

describe('access settings', () => {
  it('skips the sign-in for local addresses only when asked', async () => {
    const app = buildServer({
      access: memoryAccess({
        method: 'forms',
        required: 'disabledForLocalAddresses',
        username: 'admin',
        password: 'password123'
      })
    })
    const call = (remoteAddress: string): Promise<number> =>
      app
        .inject({ method: 'POST', url: '/api/invoke/jobs:list', remoteAddress })
        .then((r) => r.statusCode)
    expect(await call('192.168.1.20')).toBe(200)
    expect(await call('127.0.0.1')).toBe(200)
    expect(await call(REMOTE)).toBe(401)
    await app.close()
  })

  it('shows the settings to the UI only, never to the read-only key', async () => {
    const app = buildServer()
    expect((await app.inject({ method: 'GET', url: '/api/auth/config' })).statusCode).toBe(401)
    const withKey = await app.inject({
      method: 'GET',
      url: '/api/auth/config',
      headers: { 'x-api-key': 'bsk_read_only_1234567890' }
    })
    expect(withKey.statusCode).toBe(403)

    const cookie = await signIn(app)
    const res = await app.inject({ method: 'GET', url: '/api/auth/config', headers: { cookie } })
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.json()).toEqual({
      ok: true,
      data: { method: 'forms', required: 'enabled', username: 'admin' }
    })
    await app.close()
  })

  it('changing the password signs out other browsers and keeps this one signed in', async () => {
    const app = buildServer()
    const mine = await signIn(app)
    const other = await signIn(app)

    const res = await app.inject({
      method: 'PUT',
      url: '/api/auth/config',
      headers: { cookie: mine },
      payload: {
        method: 'forms',
        required: 'enabled',
        username: 'admin',
        password: 'new-password-1'
      }
    })
    expect(res.statusCode).toBe(200)
    const fresh = sessionCookieFrom(res)
    expect(await sessionOf(app, other)).toMatchObject({ authenticated: false })
    expect(await sessionOf(app, mine)).toMatchObject({ authenticated: false })
    expect(await sessionOf(app, fresh)).toMatchObject({ authenticated: true })

    const old = await app.inject({ method: 'POST', url: '/api/auth/login', payload: CREDENTIALS })
    expect(old.statusCode).toBe(401)
    await signIn(app, { username: 'admin', password: 'new-password-1' })
    await app.close()
  })

  it('refuses a new user name without a password, and opens the UI with method none', async () => {
    const app = buildServer()
    const cookie = await signIn(app)
    const renamed = await app.inject({
      method: 'PUT',
      url: '/api/auth/config',
      headers: { cookie },
      payload: { method: 'forms', required: 'enabled', username: 'someone' }
    })
    expect(renamed.statusCode).toBe(400)
    expect(renamed.json()).toMatchObject({ error: { code: 'INVALID_INPUT' } })

    const none = await app.inject({
      method: 'PUT',
      url: '/api/auth/config',
      headers: { cookie },
      payload: { method: 'none', required: 'enabled' }
    })
    expect(none.statusCode).toBe(200)
    expect(await sessionOf(app)).toMatchObject({ authenticated: true, method: 'none' })
    await app.close()
  })
})
