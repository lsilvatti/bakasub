import type { FastifyInstance } from 'fastify'
import { describe, expect, it, vi } from 'vitest'
import { createEventBus } from '../../main/events/event-bus'
import { OperationRegistry } from '../../main/operations'
import { defineOperation } from '../../main/operations/operation'
import { headlessFilePicker } from '../platform/headless-ports'
import { AuthRateLimiter, SessionStore, timingSafeEqualText } from './auth'
import { createHttpServer } from './create-http-server'

const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }

function buildServer(
  opts: {
    adminToken?: string
    readKey?: string | null
    corsOrigins?: string[]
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
      adminToken: opts.adminToken ?? 'admin-secret-token',
      getReadApiKey: async () =>
        opts.readKey === undefined ? 'bsk_read_only_1234567890' : opts.readKey,
      corsOrigins: opts.corsOrigins,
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

describe('SessionStore & AuthRateLimiter', () => {
  it('expires sessions after TTL and deletes on logout', () => {
    let time = 1_000
    const store = new SessionStore({ ttlMs: 5_000, now: () => time })
    const sid = store.create()
    expect(store.verify(sid)).toBe(true)
    time = 6_000
    expect(store.verify(sid)).toBe(false)

    const sid2 = store.create()
    store.delete(sid2)
    expect(store.verify(sid2)).toBe(false)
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

describe('HTTP authentication, API keys, rate limit and CORS', () => {
  it('rejects unauthenticated requests with 401 while keeping /healthz and /api/auth/session public', async () => {
    const app = buildServer()
    expect((await app.inject({ method: 'GET', url: '/healthz' })).statusCode).toBe(200)
    expect((await app.inject({ method: 'GET', url: '/api/auth/session' })).json()).toEqual({
      ok: true,
      data: { authenticated: false }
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
    const app = buildServer({ adminToken: 'my-admin-token' })

    const wrong = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { token: 'nope' }
    })
    expect(wrong.statusCode).toBe(401)

    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { token: 'my-admin-token' }
    })
    expect(login.statusCode).toBe(200)
    const setCookie = String(login.headers['set-cookie'])
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('SameSite=Lax')
    expect(setCookie).toContain('Path=/')

    const cookie = sessionCookieFrom(login)
    expect(
      (await app.inject({ method: 'GET', url: '/api/auth/session', headers: { cookie } })).json()
    ).toEqual({ ok: true, data: { authenticated: true } })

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
      adminToken: 'real-token',
      loginRateLimit: { maxAttempts: 2, windowMs: 60_000 }
    })
    for (let i = 0; i < 2; i++) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: { token: 'wrong' }
      })
      expect(res.statusCode).toBe(401)
    }
    const blocked = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      payload: { token: 'real-token' }
    })
    expect(blocked.statusCode).toBe(429)
    expect(blocked.headers['retry-after']).toBeDefined()
    expect(blocked.json()).toMatchObject({ ok: false, error: { code: 'RATE_LIMITED' } })
    await app.close()
  })

  it('enforces restrictive Origin/CORS checks', async () => {
    const app = buildServer({
      adminToken: 'tok',
      corsOrigins: ['https://trusted.example']
    })

    const evil = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { host: '127.0.0.1:8080', origin: 'https://evil.example' },
      payload: { token: 'tok' }
    })
    expect(evil.statusCode).toBe(403)
    expect(evil.headers['access-control-allow-origin']).toBeUndefined()

    const nullOrigin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { host: '127.0.0.1:8080', origin: 'null' },
      payload: { token: 'tok' }
    })
    expect(nullOrigin.statusCode).toBe(403)

    const sameOrigin = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      headers: { host: '127.0.0.1:8080', origin: 'http://127.0.0.1:8080' },
      payload: { token: 'tok' }
    })
    expect(sameOrigin.statusCode).toBe(200)
    expect(sameOrigin.headers['access-control-allow-origin']).toBeUndefined()

    const preflight = await app.inject({
      method: 'OPTIONS',
      url: '/api/readonly/stats',
      headers: { host: '127.0.0.1:8080', origin: 'https://trusted.example' }
    })
    expect(preflight.statusCode).toBe(204)
    expect(preflight.headers['access-control-allow-origin']).toBe('https://trusted.example')

    await app.close()
  })
})
