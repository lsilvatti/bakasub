import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import type { IpcError, IpcResult } from '../../shared/ipc-contract'
import {
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
  AUTH_SESSION_PATH,
  AUTH_TOKEN_PATH,
  AUTH_TOKEN_ROTATE_PATH,
  type AdminTokenInfo
} from '../../shared/web-api'
import type { AdminTokenSource } from './admin-token'
import { parseCookies, serializeCookie } from './cookies'

export type AuthScope = 'public' | 'ui' | 'readonly'

declare module 'fastify' {
  interface FastifyContextConfig {
    auth?: AuthScope
  }
}

export const SESSION_COOKIE = 'bakasub_session'
const DEFAULT_SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000
const MAX_SESSIONS = 256
const MAX_RATE_KEYS = 10_000

/** Per-process HMAC key so constant-time comparisons never leak token length. */
const COMPARE_KEY = randomBytes(32)

/** Constant-time equality for arbitrary-length secrets via fixed-size HMAC-SHA256 digests. */
export function timingSafeEqualText(a: string, b: string): boolean {
  const da = createHmac('sha256', COMPARE_KEY).update(a, 'utf8').digest()
  const db = createHmac('sha256', COMPARE_KEY).update(b, 'utf8').digest()
  return timingSafeEqual(da, db)
}

export class SessionStore {
  private readonly sessions = new Map<string, { expiresAt: number }>()
  private readonly ttlMs: number
  private readonly now: () => number

  constructor(opts: { ttlMs?: number; now?: () => number } = {}) {
    this.ttlMs = opts.ttlMs ?? DEFAULT_SESSION_TTL_MS
    this.now = opts.now ?? (() => Date.now())
  }

  create(): string {
    const now = this.now()
    if (this.sessions.size >= MAX_SESSIONS) {
      for (const [k, v] of this.sessions) {
        if (v.expiresAt <= now) this.sessions.delete(k)
      }
      while (this.sessions.size >= MAX_SESSIONS) {
        const oldest = this.sessions.keys().next().value
        if (oldest === undefined) break
        this.sessions.delete(oldest)
      }
    }
    const id = randomBytes(32).toString('base64url')
    this.sessions.set(id, { expiresAt: now + this.ttlMs })
    return id
  }

  verify(id: string | undefined): boolean {
    if (!id) return false
    const entry = this.sessions.get(id)
    if (!entry) return false
    const now = this.now()
    if (entry.expiresAt <= now) {
      this.sessions.delete(id)
      return false
    }
    return true
  }

  delete(id: string | undefined): void {
    if (id) this.sessions.delete(id)
  }

  /** Ends every session (the login token changed). */
  clear(): void {
    this.sessions.clear()
  }

  get maxAgeSeconds(): number {
    return Math.floor(this.ttlMs / 1000)
  }
}

export class AuthRateLimiter {
  private readonly buckets = new Map<string, number[]>()
  private readonly maxAttempts: number
  private readonly windowMs: number
  private readonly now: () => number

  constructor(opts: { maxAttempts: number; windowMs: number; now?: () => number }) {
    this.maxAttempts = opts.maxAttempts
    this.windowMs = opts.windowMs
    this.now = opts.now ?? (() => Date.now())
  }

  /** Returns `null` when allowed, or seconds until the oldest attempt in the window expires. */
  retryAfterSeconds(ip: string): number | null {
    const list = this.prune(ip, this.now())
    if (!list || list.length < this.maxAttempts) return null
    const waitMs = list[0] + this.windowMs - this.now()
    return Math.max(1, Math.ceil(waitMs / 1000))
  }

  recordFailure(ip: string): void {
    const now = this.now()
    if (!this.buckets.has(ip) && this.buckets.size >= MAX_RATE_KEYS) {
      const oldest = this.buckets.keys().next().value
      if (oldest !== undefined) this.buckets.delete(oldest)
    }
    const list = this.prune(ip, now) ?? []
    list.push(now)
    this.buckets.set(ip, list)
  }

  reset(ip: string): void {
    this.buckets.delete(ip)
  }

  private prune(ip: string, now: number): number[] | null {
    const list = this.buckets.get(ip)
    if (!list) return null
    const cutoff = now - this.windowMs
    const kept = list.filter((ts) => ts > cutoff)
    if (kept.length === 0) {
      this.buckets.delete(ip)
      return null
    }
    if (kept.length !== list.length) this.buckets.set(ip, kept)
    return kept
  }
}

export interface AuthOptions {
  /** Web login token (`BAKASUB_ADMIN_TOKEN` or vault-generated), read on every login. */
  adminToken: AdminTokenSource
  /** Current read-only dashboard API key from the vault (`null` = none configured). */
  getReadApiKey: () => Promise<string | null>
  sessionTtlMs?: number
  loginRateLimit?: { maxAttempts: number; windowMs: number }
  apiRateLimit?: { maxAttempts: number; windowMs: number }
  now?: () => number
}

const failure = (code: IpcError['code'], message: string): IpcResult<never> => ({
  ok: false,
  error: { code, message }
})

function forwardedProto(req: FastifyRequest): 'http' | 'https' {
  const raw = req.headers['x-forwarded-proto']
  const first = (Array.isArray(raw) ? raw[0] : raw)?.split(',')[0]?.trim().toLowerCase()
  if (first === 'https' || first === 'http') return first
  return req.protocol === 'https' ? 'https' : 'http'
}

/**
 * Extracts a presented API key from `x-api-key` or `Authorization: Bearer <token>`.
 * Returns `null` when neither header is present; returns `''` if the header is present but
 * malformed/empty so it is rejected with 401 rather than falling through to cookies.
 */
function extractPresentedApiKey(req: FastifyRequest): string | null {
  const apiKeyHeader = req.headers['x-api-key']
  if (apiKeyHeader !== undefined) {
    if (Array.isArray(apiKeyHeader)) return apiKeyHeader[0]?.trim() ?? ''
    return apiKeyHeader.trim()
  }
  const auth = req.headers.authorization
  if (auth !== undefined) {
    const match = /^Bearer\s+(.+)$/i.exec(auth.trim())
    return match ? match[1].trim() : ''
  }
  return null
}

/**
 * Same-origin only: the UI is served by this server, and dashboards fetch server-side (no
 * `Origin`). Requests without `Origin` pass; `Origin: null` and other origins do not.
 */
function checkOrigin(req: FastifyRequest): boolean {
  const rawOrigin = req.headers.origin
  if (rawOrigin === undefined) return true

  let parsed: URL
  try {
    parsed = new URL(rawOrigin)
  } catch {
    return false
  }
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.origin !== rawOrigin
  ) {
    return false
  }
  const host = req.headers.host?.trim()
  return host ? `${forwardedProto(req)}://${host}` === parsed.origin : false
}

function defaultScopeFor(req: FastifyRequest): AuthScope {
  if (req.routeOptions.config?.auth) return req.routeOptions.config.auth
  const urlPath = req.url.split('?')[0]
  if (urlPath.startsWith('/api/') || urlPath.startsWith('/artwork/')) return 'ui'
  return 'public'
}

/**
 * Installs the same-origin check, brute-force rate limiting, session cookie validation, read-only
 * API key enforcement, and the `/api/auth/*` endpoints.
 */
export function registerAuth(app: FastifyInstance, opts: AuthOptions): void {
  const sessions = new SessionStore({ ttlMs: opts.sessionTtlMs, now: opts.now })
  const loginLimiter = new AuthRateLimiter({
    maxAttempts: opts.loginRateLimit?.maxAttempts ?? 10,
    windowMs: opts.loginRateLimit?.windowMs ?? 5 * 60 * 1000,
    now: opts.now
  })
  const apiLimiter = new AuthRateLimiter({
    maxAttempts: opts.apiRateLimit?.maxAttempts ?? 30,
    windowMs: opts.apiRateLimit?.windowMs ?? 60 * 1000,
    now: opts.now
  })

  const startSession = (req: FastifyRequest, reply: FastifyReply): void => {
    reply.header(
      'set-cookie',
      serializeCookie(SESSION_COOKIE, sessions.create(), {
        httpOnly: true,
        sameSite: 'Lax',
        path: '/',
        maxAge: sessions.maxAgeSeconds,
        secure: forwardedProto(req) === 'https'
      })
    )
  }

  app.addHook('onRequest', async (req, reply) => {
    if (!checkOrigin(req)) {
      return reply.status(403).send(failure('FORBIDDEN', 'Origin not allowed'))
    }
    if (req.method === 'OPTIONS') {
      return reply.status(204).send()
    }

    const scope = defaultScopeFor(req)
    if (scope === 'public') return

    const presentedKey = extractPresentedApiKey(req)
    if (presentedKey !== null) {
      const wait = apiLimiter.retryAfterSeconds(req.ip)
      if (wait !== null) {
        return reply
          .header('retry-after', String(wait))
          .status(429)
          .send(failure('RATE_LIMITED', 'Too many authentication attempts'))
      }
      const storedKey = await opts.getReadApiKey()
      if (!storedKey || !presentedKey || !timingSafeEqualText(presentedKey, storedKey)) {
        apiLimiter.recordFailure(req.ip)
        return reply.status(401).send(failure('UNAUTHORIZED', 'Invalid API key'))
      }
      apiLimiter.reset(req.ip)
      if (scope === 'ui') {
        return reply.status(403).send(failure('FORBIDDEN', 'API key is read-only'))
      }
      return
    }

    const cookies = parseCookies(req.headers.cookie)
    if (!sessions.verify(cookies[SESSION_COOKIE])) {
      return reply.status(401).send(failure('UNAUTHORIZED', 'Authentication required'))
    }
  })

  const api = app.withTypeProvider<ZodTypeProvider>()

  api.get(AUTH_SESSION_PATH, { config: { auth: 'public' } }, (req) => {
    const cookies = parseCookies(req.headers.cookie)
    return { ok: true as const, data: { authenticated: sessions.verify(cookies[SESSION_COOKIE]) } }
  })

  api.post(
    AUTH_LOGIN_PATH,
    {
      config: { auth: 'public' },
      schema: { body: z.object({ token: z.string().min(1).max(512) }) }
    },
    (req, reply) => {
      const wait = loginLimiter.retryAfterSeconds(req.ip)
      if (wait !== null) {
        return reply
          .header('retry-after', String(wait))
          .status(429)
          .send(failure('RATE_LIMITED', 'Too many login attempts'))
      }
      if (!timingSafeEqualText(req.body.token, opts.adminToken.current())) {
        loginLimiter.recordFailure(req.ip)
        return reply.status(401).send(failure('UNAUTHORIZED', 'Invalid token'))
      }
      loginLimiter.reset(req.ip)
      startSession(req, reply)
      return reply.status(200).send({ ok: true, data: { authenticated: true } })
    }
  )

  const tokenInfo = (): AdminTokenInfo => ({
    token: opts.adminToken.current(),
    fixed: opts.adminToken.fixed
  })

  api.get(AUTH_TOKEN_PATH, { config: { auth: 'ui' } }, (_req, reply) => {
    reply.header('cache-control', 'no-store')
    return { ok: true as const, data: tokenInfo() }
  })

  api.post(AUTH_TOKEN_ROTATE_PATH, { config: { auth: 'ui' } }, async (req, reply) => {
    reply.header('cache-control', 'no-store')
    if (opts.adminToken.fixed) {
      return reply
        .status(403)
        .send(failure('FORBIDDEN', 'The login token is set by BAKASUB_ADMIN_TOKEN'))
    }
    await opts.adminToken.rotate()
    // Whoever signed in with the old token is signed out; this browser keeps a fresh session.
    sessions.clear()
    startSession(req, reply)
    return reply.status(200).send({ ok: true, data: tokenInfo() })
  })

  api.post(AUTH_LOGOUT_PATH, { config: { auth: 'public' } }, (req, reply) => {
    const cookies = parseCookies(req.headers.cookie)
    sessions.delete(cookies[SESSION_COOKIE])
    reply.header(
      'set-cookie',
      serializeCookie(SESSION_COOKIE, '', {
        httpOnly: true,
        sameSite: 'Lax',
        path: '/',
        maxAge: 0,
        secure: forwardedProto(req) === 'https'
      })
    )
    return reply.status(200).send({ ok: true, data: { authenticated: false } })
  })
}
