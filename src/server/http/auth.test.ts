import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { createEventBus } from '../../main/events/event-bus'
import { OperationRegistry } from '../../main/operations'
import { defineOperation } from '../../main/operations/operation'
import { headlessFilePicker } from '../platform/headless-ports'
import {
  AuthRateLimiter,
  ORIGIN_SCHEME_WARN_INTERVAL_MS,
  timingSafeEqualText,
  type AuthAccess
} from './auth'
import { AuthConfigStore } from './auth-config'
import { memoryAccess } from './auth-test-support'
import { createHttpServer } from './create-http-server'
import { isLocalAddress } from './local-address'
import { rateLimitKey } from './rate-key'
import { RevokedSessions } from './revoked-sessions'
import { SignedSessions } from './session-token'

const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
/** `inject` comes from 127.0.0.1 by default, a local address. */
const REMOTE = '203.0.113.7'
const CREDENTIALS = { username: 'admin', password: 'password123' }

const SETUP_CODE = 'ABCD-EFGH'

function buildServer(
  opts: {
    access?: AuthAccess
    readKey?: string | null
    now?: () => number
    loginRateLimit?: { maxAttempts: number; windowMs: number }
    maxConcurrentLogins?: number
    allowedHosts?: string[]
    trustProxy?: string[]
    setupCode?: string | null
    revokedSessions?: RevokedSessions
  } = {}
): FastifyInstance {
  const operations = new OperationRegistry([defineOperation('jobs:list', { handle: () => [] })])
  return createHttpServer({
    operations,
    events: createEventBus(),
    version: '1.0.0',
    log,
    context: () => ({ files: headlessFilePicker }),
    allowedHosts: opts.allowedHosts,
    trustProxy: opts.trustProxy,
    auth: {
      access: opts.access ?? memoryAccess(),
      getReadApiKey: async () =>
        opts.readKey === undefined ? 'bsk_read_only_1234567890' : opts.readKey,
      now: opts.now,
      setupCode: opts.setupCode === undefined ? SETUP_CODE : opts.setupCode,
      loginRateLimit: opts.loginRateLimit,
      maxConcurrentLogins: opts.maxConcurrentLogins,
      revokedSessions: opts.revokedSessions
    },
    routes: async (app) => {
      app.get('/api/readonly/stats', { config: { auth: 'readonly' } }, () => ({
        ok: true,
        data: { queue: 0 }
      }))
      // Stand-ins for the web routes, which declare no scope (so they need a session).
      app.get('/api/fs/list', () => ({ ok: true, data: [] }))
      app.get('/artwork/*', () => ({ ok: true, data: 'img' }))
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
      { secret: () => 's'.repeat(32), stamp: () => stamp, notBefore: () => 0 },
      { ttlMs: 5_000, now: () => time }
    )
    const sid = sessions.issue()
    expect(sessions.verify(sid)).toBe(true)
    expect(sessions.verify(`${sid.slice(0, -2)}xx`)).toBe(false)
    expect(sessions.verify('v2.zzzz.nonce')).toBe(false)
    time = 6_000
    expect(sessions.verify(sid)).toBe(false)

    const other = sessions.issue()
    sessions.revoke(other)
    expect(sessions.verify(other)).toBe(false)

    const third = sessions.issue()
    stamp = 'b'
    expect(sessions.verify(third)).toBe(false)
  })

  it('refuses sessions issued before notBefore and the old v1 format', () => {
    let time = 10_000
    let notBefore = 0
    const sessions = new SignedSessions(
      { secret: () => 's'.repeat(32), stamp: () => 'a', notBefore: () => notBefore },
      { ttlMs: 60_000, now: () => time }
    )
    const old = sessions.issue()
    time = 20_000
    notBefore = 20_000
    expect(sessions.verify(old)).toBe(false)
    // Issued in the same millisecond as "sign out everywhere": the caller's new session.
    expect(sessions.verify(sessions.issue())).toBe(true)
    const [, , nonce, signature] = old.split('.')
    expect(sessions.verify(`v1.${(time + 1_000).toString(36)}.${nonce}.${signature}`)).toBe(false)
  })

  it('renews a session past half of its life, keeping it revocable', () => {
    let time = 0
    const sessions = new SignedSessions(
      { secret: () => 's'.repeat(32), stamp: () => 'a', notBefore: () => 0 },
      { ttlMs: 10_000, now: () => time }
    )
    const first = sessions.issue()
    time = 4_999
    expect(sessions.renewal(first)).toBeNull()
    time = 5_000
    const renewed = sessions.renewal(first)
    expect(renewed).not.toBeNull()
    expect(renewed).not.toBe(first)
    expect(renewed?.split('.')[2]).toBe(first.split('.')[2])
    time = 12_000
    expect(sessions.verify(first)).toBe(false)
    expect(sessions.verify(renewed ?? '')).toBe(true)
    expect(sessions.renewal('v2.0.x.y')).toBeNull()

    // Signing out with the older copy also refuses the renewed one.
    const other = sessions.issue()
    time = 17_000
    const otherRenewed = sessions.renewal(other) ?? ''
    sessions.revoke(other)
    expect(sessions.verify(otherRenewed)).toBe(false)
    time = 26_000
    expect(sessions.verify(otherRenewed)).toBe(false)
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

  it('keys IPv4 by address and IPv6 by its /64 prefix', () => {
    expect(rateLimitKey('203.0.113.7')).toBe('203.0.113.7')
    expect(rateLimitKey('::ffff:203.0.113.7')).toBe('203.0.113.7')
    expect(rateLimitKey('2001:db8:1:2:3:4:5:6')).toBe('2001:db8:1:2::/64')
    expect(rateLimitKey('2001:DB8:0001:0002::ffff')).toBe('2001:db8:1:2::/64')
    expect(rateLimitKey('2001:db8::1')).toBe('2001:db8:0:0::/64')
    expect(rateLimitKey('fe80::1%eth0')).toBe('fe80:0:0:0::/64')
    expect(rateLimitKey('::1')).toBe('0:0:0:0::/64')
    expect(rateLimitKey('64:ff9b::192.0.2.1')).toBe('64:ff9b:0:0::/64')
    expect(rateLimitKey(undefined)).toBe('unknown')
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

  it('needs a session on percent-encoded paths that the router decodes (fail-closed scope)', async () => {
    const app = buildServer({
      access: memoryAccess({
        method: 'forms',
        required: 'disabledForLocalAddresses',
        username: CREDENTIALS.username,
        password: CREDENTIALS.password
      })
    })
    for (const req of [
      { method: 'POST' as const, url: '/%61pi/invoke/jobs:list' },
      { method: 'POST' as const, url: '/api/%69nvoke/jobs:list' },
      { method: 'GET' as const, url: '/api/%65vents' },
      { method: 'GET' as const, url: '/%61pi/events' },
      { method: 'GET' as const, url: '/%61pi/fs/list' },
      { method: 'GET' as const, url: '/api/%66s/list' },
      { method: 'GET' as const, url: '/%61rtwork/tmdb/w92/a.jpg' },
      { method: 'GET' as const, url: '/%2561pi/invoke/jobs:list' },
      { method: 'GET' as const, url: '/no-such-route' }
    ]) {
      const res = await app.inject({ ...req, remoteAddress: REMOTE })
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

  it('lets at most maxAttempts parallel wrong logins reach the password check', async () => {
    const access = memoryAccess()
    const realVerify = access.verify
    const verify = vi.fn(async (u: string, p: string) => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      return realVerify(u, p)
    })
    access.verify = verify
    const app = buildServer({
      access,
      loginRateLimit: { maxAttempts: 5, windowMs: 60_000 },
      maxConcurrentLogins: 50
    })
    const results = await Promise.all(
      Array.from({ length: 50 }, () =>
        app.inject({
          method: 'POST',
          url: '/api/auth/login',
          remoteAddress: REMOTE,
          payload: { username: 'admin', password: 'wrong' }
        })
      )
    )
    const codes = results.map((r) => r.statusCode)
    expect(verify).toHaveBeenCalledTimes(5)
    expect(codes.filter((c) => c === 401)).toHaveLength(5)
    expect(codes.filter((c) => c === 429)).toHaveLength(45)
    await app.close()
  })

  it('caps password checks running at once across all clients', async () => {
    const access = memoryAccess()
    const realVerify = access.verify
    const verify = vi.fn(async (u: string, p: string) => {
      await new Promise((resolve) => setTimeout(resolve, 20))
      return realVerify(u, p)
    })
    access.verify = verify
    const app = buildServer({ access, maxConcurrentLogins: 2 })
    const results = await Promise.all(
      Array.from({ length: 6 }, (_, i) =>
        app.inject({
          method: 'POST',
          url: '/api/auth/login',
          remoteAddress: `203.0.113.${10 + i}`,
          payload: { username: 'admin', password: 'wrong' }
        })
      )
    )
    expect(verify).toHaveBeenCalledTimes(2)
    expect(results.filter((r) => r.statusCode === 429)).toHaveLength(4)
    // The slots are free again once the checks finish.
    const later = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: '203.0.113.99',
      payload: CREDENTIALS
    })
    expect(later.statusCode).toBe(200)
    await app.close()
  })

  it('clears the attempts after a correct password', async () => {
    const app = buildServer({ loginRateLimit: { maxAttempts: 3, windowMs: 60_000 } })
    const login = (payload: object): Promise<LightMyRequestResponse> =>
      app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: REMOTE, payload })
    const wrong = { username: 'admin', password: 'wrong' }
    expect((await login(wrong)).statusCode).toBe(401)
    expect((await login(wrong)).statusCode).toBe(401)
    expect((await login(CREDENTIALS)).statusCode).toBe(200)
    for (let i = 0; i < 3; i++) expect((await login(wrong)).statusCode).toBe(401)
    expect((await login(wrong)).statusCode).toBe(429)
    await app.close()
  })

  it('shares one login bucket across an IPv6 /64', async () => {
    const app = buildServer({ loginRateLimit: { maxAttempts: 2, windowMs: 60_000 } })
    const login = (remoteAddress: string): Promise<LightMyRequestResponse> =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress,
        payload: { username: 'admin', password: 'wrong' }
      })
    expect((await login('2001:db8::1')).statusCode).toBe(401)
    expect((await login('2001:db8::2')).statusCode).toBe(401)
    expect((await login('2001:db8::ffff:1')).statusCode).toBe(429)
    expect((await login('2001:db8:0:1::1')).statusCode).toBe(401)
    await app.close()
  })

  it('counts parallel wrong API keys before checking them', async () => {
    const app = buildServer()
    const results = await Promise.all(
      Array.from({ length: 40 }, () =>
        app.inject({
          method: 'GET',
          url: '/api/readonly/stats',
          remoteAddress: REMOTE,
          headers: { 'x-api-key': 'bsk_wrong' }
        })
      )
    )
    const codes = results.map((r) => r.statusCode)
    expect(codes.filter((c) => c === 401)).toHaveLength(30)
    expect(codes.filter((c) => c === 429)).toHaveLength(10)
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

  describe('X-Forwarded-Proto', () => {
    const PROXY = '172.18.0.5'
    const HTTPS_HEADERS = { 'x-forwarded-proto': 'https' }
    const login = (
      app: FastifyInstance,
      headers: Record<string, string>
    ): Promise<LightMyRequestResponse> =>
      app.inject({
        method: 'POST',
        url: '/api/auth/login',
        remoteAddress: PROXY,
        headers,
        payload: CREDENTIALS
      })

    it('ignores the header from a peer BAKASUB_TRUST_PROXY does not list', async () => {
      const app = buildServer()
      const res = await login(app, HTTPS_HEADERS)
      expect(res.statusCode).toBe(200)
      expect(String(res.headers['set-cookie'])).not.toMatch(/;\s*Secure/i)
      await app.close()
    })

    it('sets Secure on the session cookie when the proxy is trusted', async () => {
      const app = buildServer({ trustProxy: ['172.18.0.0/16'] })
      const res = await login(app, HTTPS_HEADERS)
      expect(res.statusCode).toBe(200)
      expect(String(res.headers['set-cookie'])).toMatch(/;\s*Secure/i)
      await app.close()
    })

    it('names the cookie __Host- over HTTPS, refuses the plain name there and clears both on sign-out', async () => {
      const app = buildServer({ trustProxy: ['172.18.0.0/16'] })
      const invoke = (
        cookie: string,
        headers: Record<string, string> = HTTPS_HEADERS
      ): Promise<LightMyRequestResponse> =>
        app.inject({
          method: 'POST',
          url: '/api/invoke/jobs:list',
          remoteAddress: PROXY,
          headers: { ...headers, cookie }
        })

      const secure = await login(app, HTTPS_HEADERS)
      expect(secure.statusCode).toBe(200)
      const setCookie = String(secure.headers['set-cookie'])
      expect(setCookie).toMatch(/^__Host-bakasub_session=/)
      expect(setCookie).toMatch(/;\s*Secure/i)
      expect(setCookie).toMatch(/;\s*Path=\//)
      expect(setCookie).not.toMatch(/;\s*Domain=/i)
      const secureCookie = sessionCookieFrom(secure)
      expect((await invoke(secureCookie)).statusCode).toBe(200)

      // Plain HTTP (no forwarded scheme): the session keeps the plain name and works over HTTP,
      // but over HTTPS only `__Host-` is read (a tossed plain cookie must not open a session).
      const plain = await login(app, {})
      expect(String(plain.headers['set-cookie'])).toMatch(/^bakasub_session=/)
      const plainCookie = sessionCookieFrom(plain)
      expect((await invoke(plainCookie, {})).statusCode).toBe(200)
      expect((await invoke(plainCookie)).statusCode).toBe(401)
      // A valid __Host- session still works when a plain cookie is planted next to it.
      expect((await invoke(`${plainCookie}; ${secureCookie}`)).statusCode).toBe(200)
      // The secure session's value under the plain name is refused over HTTPS too.
      const tossed = secureCookie.replace(/^__Host-/, '')
      expect((await invoke(tossed)).statusCode).toBe(401)
      expect((await invoke(tossed, {})).statusCode).toBe(200)

      // Sign-out over HTTPS revokes both sessions and clears both names.
      const logout = await app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        remoteAddress: PROXY,
        headers: { ...HTTPS_HEADERS, cookie: `${secureCookie}; ${plainCookie}` }
      })
      const cleared = logout.headers['set-cookie'] as string[]
      expect(cleared.map((c) => c.split('=')[0])).toEqual([
        '__Host-bakasub_session',
        'bakasub_session'
      ])
      expect(cleared.every((c) => /Max-Age=0/.test(c))).toBe(true)
      expect((await invoke(secureCookie)).statusCode).toBe(401)
      expect((await invoke(plainCookie, {})).statusCode).toBe(401)
      await app.close()
    })

    it('checks Origin against the scheme the trusted proxy reports', async () => {
      const origin = { host: 'bakasub.example.com', origin: 'https://bakasub.example.com' }
      const allowedHosts = ['bakasub.example.com']
      const untrusted = buildServer({ allowedHosts })
      expect((await login(untrusted, { ...origin, ...HTTPS_HEADERS })).statusCode).toBe(403)
      await untrusted.close()

      const trusted = buildServer({ allowedHosts, trustProxy: ['172.18.0.0/16'] })
      expect((await login(trusted, { ...origin, ...HTTPS_HEADERS })).statusCode).toBe(200)
      await trusted.close()
    })

    it('warns, throttled, when Origin differs from the request only by scheme', async () => {
      log.warn.mockClear()
      let t = 1_000_000
      const app = buildServer({ allowedHosts: ['bakasub.example.com'], now: () => t })
      const headers = { host: 'bakasub.example.com', origin: 'https://bakasub.example.com' }
      const schemeWarnings = (): unknown[][] =>
        log.warn.mock.calls.filter(([m]) => String(m).startsWith('Refused Origin'))

      for (let i = 0; i < 5; i++) expect((await login(app, headers)).statusCode).toBe(403)
      expect(schemeWarnings()).toHaveLength(1)
      expect(String(schemeWarnings()[0][0])).toContain('BAKASUB_TRUST_PROXY')

      // A foreign origin is refused without this hint.
      const evil = { host: 'bakasub.example.com', origin: 'https://evil.example' }
      expect((await login(app, evil)).statusCode).toBe(403)
      expect(schemeWarnings()).toHaveLength(1)

      t += ORIGIN_SCHEME_WARN_INTERVAL_MS - 1
      expect((await login(app, headers)).statusCode).toBe(403)
      expect(schemeWarnings()).toHaveLength(1)
      t += 1
      expect((await login(app, headers)).statusCode).toBe(403)
      expect(schemeWarnings()).toHaveLength(2)
      await app.close()
    })
  })
})

describe('Host allowlist (DNS rebinding)', () => {
  const LAN = '192.168.1.20'
  const invoke = (
    app: FastifyInstance,
    host: string
  ): Promise<Awaited<ReturnType<FastifyInstance['inject']>>> =>
    app.inject({
      method: 'POST',
      url: '/api/invoke/jobs:list',
      remoteAddress: LAN,
      headers: { host, origin: `http://${host}` },
      payload: {}
    })

  it('refuses a rebound public name even where local addresses skip the sign-in', async () => {
    const access = memoryAccess()
    await access.update({ method: 'forms', required: 'disabledForLocalAddresses' })
    const app = buildServer({ access })

    const evil = await invoke(app, 'evil.example:8080')
    expect(evil.statusCode).toBe(403)
    expect(evil.json()).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } })

    for (const host of [
      '192.168.1.10:8080',
      'localhost:8080',
      'nas:8080',
      'bakasub.lan',
      'nas.local',
      'box.home.arpa',
      'svc.internal:8080',
      '[::1]:8080'
    ])
      expect((await invoke(app, host)).statusCode, host).toBe(200)
    await app.close()
  })

  it('guards public routes and accepts the names in BAKASUB_ALLOWED_HOSTS', async () => {
    const app = buildServer({ allowedHosts: ['bakasub.example.com'] })
    const health = (host: string): Promise<number> =>
      app.inject({ url: '/healthz', headers: { host } }).then((r) => r.statusCode)

    expect(await health('evil.example')).toBe(403)
    expect(await health('bakasub.example.com.evil.example')).toBe(403)
    expect(await health('127.0.0.1:8080')).toBe(200)
    expect(await health('BakaSub.Example.com:443')).toBe(200)
    expect(
      (await app.inject({ url: '/api/auth/session', headers: { host: 'evil.example' } })).statusCode
    ).toBe(403)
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
      payload: { method: 'none', setupCode: SETUP_CODE }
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
      payload: { method: 'none', setupCode: SETUP_CODE }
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
      payload: { method: 'forms', username: 'admin', setupCode: SETUP_CODE }
    })
    expect(missing.statusCode).toBe(400)
    const short = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { method: 'forms', username: 'admin', password: 'short', setupCode: SETUP_CODE }
    })
    expect(short.statusCode).toBe(400)

    const setup = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      remoteAddress: REMOTE,
      payload: { method: 'forms', ...CREDENTIALS, setupCode: 'abcd efgh' }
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

  it('needs the one-time code from the log, counts wrong codes and kills it after use', async () => {
    const access = memoryAccess(null)
    const app = buildServer({ access, loginRateLimit: { maxAttempts: 3, windowMs: 60_000 } })
    const setup = (setupCode?: string): Promise<LightMyRequestResponse> =>
      app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        remoteAddress: REMOTE,
        payload: { method: 'forms', ...CREDENTIALS, ...(setupCode ? { setupCode } : {}) }
      })

    const missing = await setup()
    expect(missing.statusCode).toBe(401)
    expect(missing.json()).toMatchObject({ error: { code: 'INVALID_SETUP_CODE' } })
    const wrong = await setup('ABCD-EFGX')
    expect(wrong.statusCode).toBe(401)
    expect(wrong.json()).toMatchObject({ error: { code: 'INVALID_SETUP_CODE' } })
    expect(access.settings()).toBeNull()

    // A correct code clears the failures; the right one sets up access.
    const ok = await setup(SETUP_CODE)
    expect(ok.statusCode).toBe(200)
    expect(await access.verify('admin', 'password123')).toBe(true)

    const reused = await setup(SETUP_CODE)
    expect(reused.statusCode).toBe(409)
    expect(reused.json()).toMatchObject({ error: { code: 'SETUP_DONE' } })
    await app.close()
  })

  it('locks out an address that keeps guessing the code', async () => {
    const app = buildServer({
      access: memoryAccess(null),
      loginRateLimit: { maxAttempts: 2, windowMs: 60_000 }
    })
    const setup = (setupCode: string): Promise<LightMyRequestResponse> =>
      app.inject({
        method: 'POST',
        url: '/api/auth/setup',
        remoteAddress: REMOTE,
        payload: { method: 'none', setupCode }
      })
    expect((await setup('AAAA-AAAA')).statusCode).toBe(401)
    expect((await setup('BBBB-BBBB')).statusCode).toBe(401)
    const limited = await setup(SETUP_CODE)
    expect(limited.statusCode).toBe(429)
    expect(limited.headers['retry-after']).toBeDefined()
    // The same limit guards the sign-in.
    expect(
      (
        await app.inject({
          method: 'POST',
          url: '/api/auth/login',
          remoteAddress: REMOTE,
          payload: CREDENTIALS
        })
      ).statusCode
    ).toBe(429)
    await app.close()
  })

  it('refuses setup when the server has no code', async () => {
    const app = buildServer({ access: memoryAccess(null), setupCode: null })
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/setup',
      payload: { method: 'none', setupCode: SETUP_CODE }
    })
    expect(res.statusCode).toBe(401)
    await app.close()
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

  describe('local exception behind a reverse proxy', () => {
    const localOnly = (): AuthAccess =>
      memoryAccess({
        method: 'forms',
        required: 'disabledForLocalAddresses',
        username: 'admin',
        password: 'password123'
      })
    const call = (
      app: FastifyInstance,
      remoteAddress: string,
      headers: Record<string, string> = {}
    ): Promise<number> =>
      app
        .inject({ method: 'POST', url: '/api/invoke/jobs:list', remoteAddress, headers })
        .then((r) => r.statusCode)

    it('asks an untrusted proxy for a session and warns once', async () => {
      log.warn.mockClear()
      const app = buildServer({ access: localOnly() })
      expect(await call(app, '172.18.0.5', { 'x-forwarded-for': REMOTE })).toBe(401)
      expect(await call(app, '172.18.0.5', { forwarded: `for=${REMOTE}` })).toBe(401)
      expect(await call(app, '172.18.0.5', { 'x-real-ip': REMOTE })).toBe(401)
      expect(await call(app, '172.18.0.5')).toBe(200)
      const warnings = log.warn.mock.calls.filter(([m]) =>
        String(m).includes('BAKASUB_TRUST_PROXY')
      )
      expect(warnings).toHaveLength(1)
      await app.close()
    })

    it('decides on the forwarded address when the proxy is trusted', async () => {
      const app = buildServer({ access: localOnly(), trustProxy: ['172.18.0.0/16'] })
      expect(await call(app, '172.18.0.5', { 'x-forwarded-for': REMOTE })).toBe(401)
      expect(await call(app, '172.18.0.5', { 'x-forwarded-for': '192.168.1.20' })).toBe(200)
      // A trusted proxy that does not say who the client is (no X-Forwarded-For).
      expect(await call(app, '172.18.0.5', { 'x-real-ip': '192.168.1.20' })).toBe(401)
      // A proxy outside the trusted range is still not believed.
      expect(await call(app, '10.0.0.9', { 'x-forwarded-for': '192.168.1.20' })).toBe(401)
      await app.close()
    })

    it('keeps sessions working behind any proxy', async () => {
      const app = buildServer({ access: localOnly() })
      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: CREDENTIALS,
        remoteAddress: '172.18.0.5',
        headers: { 'x-forwarded-for': REMOTE }
      })
      const cookie = sessionCookieFrom(login)
      expect(await call(app, '172.18.0.5', { 'x-forwarded-for': REMOTE, cookie })).toBe(200)
      await app.close()
    })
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
        password: 'new-password-1',
        currentPassword: CREDENTIALS.password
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
      payload: {
        method: 'forms',
        required: 'enabled',
        username: 'someone',
        currentPassword: CREDENTIALS.password
      }
    })
    expect(renamed.statusCode).toBe(400)
    expect(renamed.json()).toMatchObject({ error: { code: 'INVALID_INPUT' } })

    const none = await app.inject({
      method: 'PUT',
      url: '/api/auth/config',
      headers: { cookie },
      payload: { method: 'none', required: 'enabled', currentPassword: CREDENTIALS.password }
    })
    expect(none.statusCode).toBe(200)
    expect(await sessionOf(app)).toMatchObject({ authenticated: true, method: 'none' })
    await app.close()
  })

  describe('changing access needs the current password while sign-in is on', () => {
    const turnOff = { method: 'none', required: 'enabled' }
    const put = (
      app: FastifyInstance,
      payload: Record<string, unknown>,
      headers: Record<string, string> = {},
      remoteAddress = REMOTE
    ): Promise<LightMyRequestResponse> =>
      app.inject({ method: 'PUT', url: '/api/auth/config', headers, payload, remoteAddress })

    it('refuses a change without it or with a wrong one, and keeps the settings', async () => {
      const app = buildServer()
      const cookie = await signIn(app)
      const missing = await put(app, turnOff, { cookie })
      expect(missing.statusCode).toBe(401)
      expect(missing.json()).toMatchObject({ error: { code: 'INVALID_CREDENTIALS' } })
      expect(missing.headers['set-cookie']).toBeUndefined()

      const wrong = await put(app, { ...turnOff, currentPassword: 'not-the-password' }, { cookie })
      expect(wrong.statusCode).toBe(401)
      expect(wrong.json()).toMatchObject({ error: { code: 'INVALID_CREDENTIALS' } })

      // Still signed in (a wrong current password is not a lost session) and nothing changed.
      expect(await sessionOf(app, cookie)).toMatchObject({ authenticated: true, method: 'forms' })
      await app.close()
    })

    it('also guards the local-network exception, which has no session', async () => {
      const access = memoryAccess({
        method: 'forms',
        required: 'disabledForLocalAddresses',
        username: 'admin',
        password: 'password123'
      })
      const app = buildServer({ access })
      const res = await put(app, { ...turnOff }, {}, '192.168.1.10')
      expect(res.statusCode).toBe(401)
      expect(access.settings()).toMatchObject({ method: 'forms' })
      const ok = await put(
        app,
        { ...turnOff, currentPassword: CREDENTIALS.password },
        {},
        '192.168.1.10'
      )
      expect(ok.statusCode).toBe(200)
      expect(access.settings()).toMatchObject({ method: 'none' })
      await app.close()
    })

    it('counts wrong current passwords in the sign-in limit, per IP', async () => {
      const app = buildServer({ loginRateLimit: { maxAttempts: 2, windowMs: 60_000 } })
      const cookie = await signIn(app)
      for (let i = 0; i < 2; i++)
        expect(
          (await put(app, { ...turnOff, currentPassword: `wrong-${i}` }, { cookie })).statusCode
        ).toBe(401)
      const blocked = await put(
        app,
        { ...turnOff, currentPassword: CREDENTIALS.password },
        { cookie }
      )
      expect(blocked.statusCode).toBe(429)
      // Same bucket as the sign-in page.
      const login = await app.inject({
        method: 'POST',
        url: '/api/auth/login',
        payload: CREDENTIALS,
        remoteAddress: REMOTE
      })
      expect(login.statusCode).toBe(429)
      await app.close()
    })

    it('accepts the right one and gives this browser a fresh session', async () => {
      const app = buildServer()
      const cookie = await signIn(app)
      const res = await put(
        app,
        {
          method: 'forms',
          required: 'enabled',
          username: 'admin',
          password: 'new-password-1',
          currentPassword: CREDENTIALS.password
        },
        { cookie }
      )
      expect(res.statusCode).toBe(200)
      expect(await sessionOf(app, cookie)).toMatchObject({ authenticated: false })
      expect(await sessionOf(app, sessionCookieFrom(res))).toMatchObject({ authenticated: true })
      await app.close()
    })

    it('does not ask for one when turning sign-in on from method none', async () => {
      const access = memoryAccess({ method: 'none', required: 'enabled', username: null })
      const app = buildServer({ access })
      const res = await put(app, {
        method: 'forms',
        required: 'enabled',
        username: 'admin',
        password: 'password123'
      })
      expect(res.statusCode).toBe(200)
      expect(await sessionOf(app, sessionCookieFrom(res))).toMatchObject({
        authenticated: true,
        method: 'forms'
      })
      await app.close()
    })
  })
})

describe('sign out everywhere and sliding sessions', () => {
  const post = (app: FastifyInstance, cookie?: string): Promise<LightMyRequestResponse> =>
    app.inject({
      method: 'POST',
      url: '/api/auth/logout-all',
      remoteAddress: REMOTE,
      headers: cookie ? { cookie } : {}
    })
  const invoke = (app: FastifyInstance, cookie: string): Promise<LightMyRequestResponse> =>
    app.inject({
      method: 'POST',
      url: '/api/invoke/jobs:list',
      remoteAddress: REMOTE,
      headers: { cookie }
    })

  it('refuses older sessions after a restart and keeps the caller signed in', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bakasub-auth-'))
    const file = join(dir, 'auth.json')
    try {
      let time = 1_000_000
      const now = (): number => time
      const { store } = await AuthConfigStore.open(file)
      await store.update({ method: 'forms', required: 'enabled', ...CREDENTIALS })
      const app = buildServer({ access: store, now })
      const other = await signIn(app)
      const mine = await signIn(app)
      time += 1_000

      expect((await post(app)).statusCode).toBe(401)
      const res = await post(app, mine)
      expect(res.statusCode).toBe(200)
      expect(res.headers['cache-control']).toBe('no-store')
      const fresh = sessionCookieFrom(res)
      expect((await invoke(app, other)).statusCode).toBe(401)
      expect((await invoke(app, mine)).statusCode).toBe(401)
      expect((await invoke(app, fresh)).statusCode).toBe(200)
      await app.close()

      // Restart: a new store read from the file, a new server with empty memory.
      const { store: reopened } = await AuthConfigStore.open(file)
      expect(reopened.sessionsNotBefore()).toBe(time)
      const restarted = buildServer({ access: reopened, now })
      expect((await invoke(restarted, other)).statusCode).toBe(401)
      expect((await invoke(restarted, mine)).statusCode).toBe(401)
      expect((await invoke(restarted, fresh)).statusCode).toBe(200)
      await restarted.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('keeps a single sign-out refused after a restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'bakasub-auth-'))
    const authFile = join(dir, 'auth.json')
    const revokedFile = join(dir, 'revoked-sessions.json')
    try {
      let time = 1_000_000
      const now = (): number => time
      const { store } = await AuthConfigStore.open(authFile)
      await store.update({ method: 'forms', required: 'enabled', ...CREDENTIALS })
      const { store: revoked } = await RevokedSessions.open(revokedFile, time)
      const app = buildServer({ access: store, now, revokedSessions: revoked })
      const gone = await signIn(app)
      const kept = await signIn(app)
      const logout = await app.inject({
        method: 'POST',
        url: '/api/auth/logout',
        remoteAddress: REMOTE,
        headers: { cookie: gone }
      })
      expect(logout.statusCode).toBe(200)
      expect((await invoke(app, gone)).statusCode).toBe(401)
      await app.close()

      // Restart: both files read again, a new server with empty memory.
      time += 1_000
      const { store: reopened } = await AuthConfigStore.open(authFile)
      const { store: reread, unreadable } = await RevokedSessions.open(revokedFile, time)
      expect(unreadable).toBe(false)
      const restarted = buildServer({ access: reopened, now, revokedSessions: reread })
      expect((await invoke(restarted, gone)).statusCode).toBe(401)
      expect((await invoke(restarted, kept)).statusCode).toBe(200)
      await restarted.close()

      // Without the file, the same restart would let the signed-out cookie back in.
      const forgetful = buildServer({ access: reopened, now })
      expect((await invoke(forgetful, gone)).statusCode).toBe(200)
      await forgetful.close()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  it('is refused without sign-in and to the read-only API key', async () => {
    const open = buildServer({
      access: memoryAccess({ method: 'none', required: 'enabled', username: null })
    })
    expect((await post(open)).statusCode).toBe(409)
    await open.close()

    const app = buildServer()
    const res = await app.inject({
      method: 'POST',
      url: '/api/auth/logout-all',
      remoteAddress: REMOTE,
      headers: { authorization: 'Bearer bsk_read_only_1234567890' }
    })
    expect(res.statusCode).toBe(403)
    await app.close()
  })

  it('sends a new cookie once a session is past half of its 7 days', async () => {
    const DAY = 24 * 60 * 60 * 1000
    let time = 50 * DAY
    const app = buildServer({ now: () => time })
    const cookie = await signIn(app)
    expect(
      String(
        (await app.inject({ method: 'POST', url: '/api/auth/login', payload: CREDENTIALS }))
          .headers['set-cookie']
      )
    ).toContain('Max-Age=604800')

    time += 3 * DAY
    const young = await invoke(app, cookie)
    expect(young.statusCode).toBe(200)
    expect(young.headers['set-cookie']).toBeUndefined()

    time += DAY
    const old = await invoke(app, cookie)
    expect(old.statusCode).toBe(200)
    const renewed = sessionCookieFrom(old)
    expect(renewed).not.toBe(cookie)

    time += 4 * DAY
    expect((await invoke(app, cookie)).statusCode).toBe(401)
    expect((await invoke(app, renewed)).statusCode).toBe(200)
    await app.close()
  })
})
