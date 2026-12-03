import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import type { IpcError, IpcResult } from '../../shared/ipc-contract'
import {
  AUTH_CONFIG_PATH,
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_PATH,
  AUTH_PASSWORD_MIN_LENGTH,
  AUTH_SESSION_PATH,
  AUTH_SETUP_PATH,
  type AuthSessionInfo,
  type AuthSettings
} from '../../shared/web-api'
import { AuthConfigError, type AuthUpdate } from './auth-config'
import { parseCookies, serializeCookie } from './cookies'
import { isLocalAddress } from './local-address'
import { timingSafeEqualText } from './secret-compare'
import { SignedSessions } from './session-token'

export { timingSafeEqualText }

export type AuthScope = 'public' | 'ui' | 'readonly'

declare module 'fastify' {
  interface FastifyContextConfig {
    auth?: AuthScope
  }
}

export const SESSION_COOKIE = 'bakasub_session'
const MAX_RATE_KEYS = 10_000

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

/** The access settings `registerAuth` reads and changes (`AuthConfigStore` on the server). */
export interface AuthAccess {
  settings(): AuthSettings | null
  readonly sessionSecret: string
  credentialStamp(): string
  update(u: AuthUpdate): Promise<void>
  verify(username: string, password: string): Promise<boolean>
}

/**
 * The access token of a version before user/password sign-in. While setup is pending it must be
 * typed once, so whoever reaches an upgraded server first cannot take it over.
 */
export interface LegacyAccessToken {
  current(): string | null
  /** Forgets it once setup is done. */
  consume(): Promise<void>
}

export interface AuthOptions {
  access: AuthAccess
  legacyToken?: LegacyAccessToken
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

const methodSchema = z.enum(['none', 'forms'])
const requiredSchema = z.enum(['enabled', 'disabledForLocalAddresses'])
const configBody = z.object({
  method: methodSchema,
  required: requiredSchema.default('enabled'),
  username: z.string().trim().min(1).max(64).optional(),
  password: z.string().min(AUTH_PASSWORD_MIN_LENGTH).max(256).optional()
})

/**
 * Installs the same-origin check, brute-force rate limiting, the session check, read-only API
 * key enforcement, and the `/api/auth/*` endpoints. Access works like Sonarr/Radarr: method
 * `none` (open) or `forms` (user and password), optionally not asked from local addresses.
 * Until someone finishes setup, only the public routes answer.
 */
export function registerAuth(app: FastifyInstance, opts: AuthOptions): void {
  const { access } = opts
  const sessions = new SignedSessions(
    { secret: () => access.sessionSecret, stamp: () => access.credentialStamp() },
    { ttlMs: opts.sessionTtlMs, now: opts.now }
  )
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
  let setupRunning = false

  const setSessionCookie = (req: FastifyRequest, reply: FastifyReply, value: string): void => {
    reply.header(
      'set-cookie',
      serializeCookie(SESSION_COOKIE, value, {
        httpOnly: true,
        sameSite: 'Lax',
        path: '/',
        maxAge: value ? sessions.maxAgeSeconds : 0,
        secure: forwardedProto(req) === 'https'
      })
    )
  }
  const startSession = (req: FastifyRequest, reply: FastifyReply): void =>
    setSessionCookie(req, reply, sessions.issue())

  const sessionCookie = (req: FastifyRequest): string | undefined =>
    parseCookies(req.headers.cookie)[SESSION_COOKIE]

  /** May this browser use the UI right now? */
  const allowed = (req: FastifyRequest): boolean => {
    const settings = access.settings()
    if (!settings) return false
    if (settings.method === 'none') return true
    if (settings.required === 'disabledForLocalAddresses' && isLocalAddress(req.ip)) return true
    return sessions.verify(sessionCookie(req))
  }

  const rateLimited = (
    limiter: AuthRateLimiter,
    req: FastifyRequest,
    reply: FastifyReply
  ): FastifyReply | null => {
    const wait = limiter.retryAfterSeconds(req.ip)
    if (wait === null) return null
    return reply
      .header('retry-after', String(wait))
      .status(429)
      .send(failure('RATE_LIMITED', 'Too many authentication attempts'))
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
      const limited = rateLimited(apiLimiter, req, reply)
      if (limited) return limited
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

    if (!allowed(req)) {
      return reply.status(401).send(failure('UNAUTHORIZED', 'Authentication required'))
    }
  })

  const api = app.withTypeProvider<ZodTypeProvider>()

  const sessionInfo = (req: FastifyRequest): AuthSessionInfo => {
    const settings = access.settings()
    return {
      authenticated: allowed(req),
      setupRequired: settings === null,
      legacyTokenRequired: settings === null && !!opts.legacyToken?.current(),
      method: settings?.method ?? null
    }
  }

  api.get(AUTH_SESSION_PATH, { config: { auth: 'public' } }, (req, reply) => {
    reply.header('cache-control', 'no-store')
    return { ok: true as const, data: sessionInfo(req) }
  })

  api.post(
    AUTH_SETUP_PATH,
    {
      config: { auth: 'public' },
      schema: { body: configBody.extend({ legacyToken: z.string().max(512).optional() }) }
    },
    async (req, reply) => {
      if (access.settings() || setupRunning)
        return reply.status(409).send(failure('SETUP_DONE', 'Access is already set up'))
      const legacy = opts.legacyToken?.current()
      if (legacy) {
        const limited = rateLimited(loginLimiter, req, reply)
        if (limited) return limited
        if (!req.body.legacyToken || !timingSafeEqualText(req.body.legacyToken.trim(), legacy)) {
          loginLimiter.recordFailure(req.ip)
          return reply.status(401).send(failure('INVALID_TOKEN', 'Invalid access token'))
        }
        loginLimiter.reset(req.ip)
      }
      const { method, required, username, password } = req.body
      if (method === 'forms' && (!username || !password))
        return reply
          .status(400)
          .send(failure('INVALID_INPUT', 'A user name and a password are required'))
      setupRunning = true
      try {
        await access.update({ method, required, username, password })
      } finally {
        setupRunning = false
      }
      await opts.legacyToken?.consume().catch(() => undefined)
      if (method === 'forms') startSession(req, reply)
      // The new cookie is not on this request yet: whoever set up access is signed in.
      return reply
        .status(200)
        .send({ ok: true, data: { ...sessionInfo(req), authenticated: true } })
    }
  )

  api.post(
    AUTH_LOGIN_PATH,
    {
      config: { auth: 'public' },
      schema: {
        body: z.object({
          username: z.string().min(1).max(64),
          password: z.string().min(1).max(256)
        })
      }
    },
    async (req, reply) => {
      const limited = rateLimited(loginLimiter, req, reply)
      if (limited) return limited
      if (access.settings()?.method !== 'forms')
        return reply.status(409).send(failure('INVALID_INPUT', 'Sign-in is not enabled'))
      if (!(await access.verify(req.body.username, req.body.password))) {
        loginLimiter.recordFailure(req.ip)
        return reply
          .status(401)
          .send(failure('INVALID_CREDENTIALS', 'Invalid user name or password'))
      }
      loginLimiter.reset(req.ip)
      startSession(req, reply)
      return reply.status(200).send({ ok: true, data: { authenticated: true } })
    }
  )

  api.post(AUTH_LOGOUT_PATH, { config: { auth: 'public' } }, (req, reply) => {
    sessions.revoke(sessionCookie(req))
    setSessionCookie(req, reply, '')
    return reply.status(200).send({ ok: true, data: { authenticated: false } })
  })

  api.get(AUTH_CONFIG_PATH, { config: { auth: 'ui' } }, (_req, reply) => {
    reply.header('cache-control', 'no-store')
    return { ok: true as const, data: access.settings() }
  })

  api.put(
    AUTH_CONFIG_PATH,
    { config: { auth: 'ui' }, schema: { body: configBody } },
    async (req, reply) => {
      reply.header('cache-control', 'no-store')
      try {
        await access.update(req.body)
      } catch (err) {
        if (err instanceof AuthConfigError)
          return reply.status(400).send(failure('INVALID_INPUT', err.message))
        throw err
      }
      // A new user or password signs every browser out; this one gets a fresh session.
      if (req.body.method === 'forms') startSession(req, reply)
      return reply.status(200).send({ ok: true, data: access.settings() })
    }
  )
}
