import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import type { ScopedLogger } from '../../main/logging/logger'
import type { IpcError, IpcResult } from '../../shared/ipc-contract'
import {
  AUTH_CONFIG_PATH,
  AUTH_LOGIN_PATH,
  AUTH_LOGOUT_ALL_PATH,
  AUTH_LOGOUT_PATH,
  AUTH_PASSWORD_MIN_LENGTH,
  AUTH_SESSION_PATH,
  AUTH_SETUP_PATH,
  type AuthSessionInfo,
  type AuthSettings
} from '../../shared/web-api'
import { AuthConfigError, type AuthUpdate } from './auth-config'
import { parseCookies, serializeCookie } from './cookies'
import { createAddressMatcher, isLocalAddress } from './local-address'
import { rateLimitKey } from './rate-key'
import type { RevokedSessions } from './revoked-sessions'
import { timingSafeEqualText } from './secret-compare'
import { SignedSessions } from './session-token'
import { setupCodeMatches } from './setup-code'

export { timingSafeEqualText }

export type AuthScope = 'public' | 'ui' | 'readonly'

declare module 'fastify' {
  interface FastifyContextConfig {
    auth?: AuthScope
  }
}

/** Session cookie on plain HTTP, and the only name before HTTPS support was added. */
export const SESSION_COOKIE = 'bakasub_session'
/**
 * Session cookie over HTTPS. The `__Host-` prefix makes the browser accept it only with `Secure`,
 * `Path=/` and no `Domain`, and no other cookie can overwrite it. Cookies are scoped by host
 * name, not port, so this does not isolate BakaSub from other containers on the same host name:
 * that needs its own host name (see docs/docker.md).
 */
export const SECURE_SESSION_COOKIE = '__Host-bakasub_session'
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
  /** Epoch ms: session cookies issued before it are refused (`0` = none). */
  sessionsNotBefore(): number
  /** Saves `at` as the new `sessionsNotBefore`, so it survives a restart. */
  signOutEverywhere(at: number): Promise<void>
  update(u: AuthUpdate): Promise<void>
  verify(username: string, password: string): Promise<boolean>
}

export interface AuthOptions {
  access: AuthAccess
  /** Current read-only dashboard API key from the vault (`null` = none configured). */
  getReadApiKey: () => Promise<string | null>
  /**
   * One-time code printed in the server log while access is not set up (`generateSetupCode`).
   * `POST /api/auth/setup` needs it; `null` or omitted = setup is refused.
   */
  setupCode?: string | null
  sessionTtlMs?: number
  /** Where single-browser sign-outs are kept; omitted = in memory only (lost on restart). */
  revokedSessions?: RevokedSessions
  loginRateLimit?: { maxAttempts: number; windowMs: number }
  apiRateLimit?: { maxAttempts: number; windowMs: number }
  /** Password checks (scrypt, 32 MiB each) allowed at once across all clients; excess gets 429. */
  maxConcurrentLogins?: number
  now?: () => number
}

/** What `registerAuth` takes from the HTTP server it is installed on. */
export interface AuthTransport {
  /** `BAKASUB_TRUST_PROXY` entries, the same list Fastify uses to set `req.ip`. */
  trustProxy?: readonly string[]
  log?: Pick<ScopedLogger, 'warn'>
}

/** What the HTTP server keeps from `registerAuth` for its long-lived streams. */
export interface AuthHandle {
  /** May this request use the UI right now? Re-checked while an `/api/events` stream is open. */
  allowed(req: FastifyRequest): boolean
  /** Called after sessions were revoked (sign-out, sign out everywhere, new credentials). */
  onRevoke(listener: () => void): void
}

const failure = (code: IpcError['code'], message: string): IpcResult<never> => ({
  ok: false,
  error: { code, message }
})

const FORWARDING_HEADERS = ['x-forwarded-for', 'forwarded', 'x-real-ip'] as const

const PROXY_WARNING =
  'A request arrived through a proxy that BAKASUB_TRUST_PROXY does not list: "Except on the ' +
  'local network" is ignored for it and the sign-in is asked. If a reverse proxy is in front ' +
  'of BakaSub, set BAKASUB_TRUST_PROXY to its IP or Docker network (e.g. 172.18.0.0/16).'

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

/** At most one `Origin` scheme warning per window, so a misconfigured proxy does not flood the log. */
export const ORIGIN_SCHEME_WARN_INTERVAL_MS = 10 * 60 * 1000

const ORIGIN_SCHEME_WARNING = (origin: string, served: string): string =>
  `Refused Origin ${origin}: this server sees the request as ${served}. If a reverse proxy ` +
  'terminates HTTPS in front of BakaSub, set BAKASUB_TRUST_PROXY to its IP or Docker network ' +
  'so the forwarded scheme is believed.'

/** `scheme-mismatch`: same host, but `http` against `https` (typically an untrusted proxy). */
type OriginCheck = 'ok' | 'forbidden' | 'scheme-mismatch'

/**
 * Same-origin only: the UI is served by this server, and dashboards fetch server-side (no
 * `Origin`). Requests without `Origin` pass; `Origin: null` and other origins do not.
 */
function checkOrigin(req: FastifyRequest): OriginCheck {
  const rawOrigin = req.headers.origin
  if (rawOrigin === undefined) return 'ok'

  let parsed: URL
  try {
    parsed = new URL(rawOrigin)
  } catch {
    return 'forbidden'
  }
  if (
    (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
    parsed.origin !== rawOrigin
  ) {
    return 'forbidden'
  }
  const host = req.headers.host?.trim()
  if (!host) return 'forbidden'
  if (`${req.protocol}://${host}` === parsed.origin) return 'ok'
  const otherScheme = req.protocol === 'https' ? 'http' : 'https'
  return `${otherScheme}://${host}` === parsed.origin ? 'scheme-mismatch' : 'forbidden'
}

/**
 * Fail-closed: the scope comes only from the matched route's config, never from `req.url`.
 * The router matches the percent-decoded path (`/%61pi/...` hits `/api/...`), so any prefix
 * check on the raw URL can be bypassed. Routes without `auth`, and the not-found handler,
 * need a session.
 */
function scopeFor(req: FastifyRequest): AuthScope {
  return req.routeOptions.config?.auth ?? 'ui'
}

const methodSchema = z.enum(['none', 'forms'])
const requiredSchema = z.enum(['enabled', 'disabledForLocalAddresses'])
const configBody = z.object({
  method: methodSchema,
  required: requiredSchema.default('enabled'),
  username: z.string().trim().min(1).max(64).optional(),
  password: z.string().min(AUTH_PASSWORD_MIN_LENGTH).max(256).optional()
})
/** Settings also proves who is changing access: the saved password while sign-in is on. */
const configUpdateBody = configBody.extend({
  currentPassword: z.string().min(1).max(256).optional()
})
/** Setup also proves the caller can read the server log: the one-time setup code. */
const setupBody = configBody.extend({
  setupCode: z.string().max(64).optional()
})

/**
 * Installs the same-origin check, brute-force rate limiting, the session check, read-only API
 * key enforcement, and the `/api/auth/*` endpoints. Access is method `none` (open) or `forms`
 * (user and password), optionally not asked from local addresses. Until someone finishes setup,
 * only the public routes answer.
 */
export function registerAuth(
  app: FastifyInstance,
  opts: AuthOptions,
  transport: AuthTransport = {}
): AuthHandle {
  const { access } = opts
  const revokeListeners: Array<() => void> = []
  const revoked = (): void => {
    for (const listener of revokeListeners) listener()
  }
  const trustedProxy = createAddressMatcher(transport.trustProxy)
  let proxyWarned = false
  const now = opts.now ?? ((): number => Date.now())
  let originWarnedAt: number | null = null
  const warnOriginScheme = (req: FastifyRequest): void => {
    const t = now()
    if (originWarnedAt !== null && t - originWarnedAt < ORIGIN_SCHEME_WARN_INTERVAL_MS) return
    originWarnedAt = t
    transport.log?.warn(ORIGIN_SCHEME_WARNING(String(req.headers.origin), req.protocol))
  }
  const sessions = new SignedSessions(
    {
      secret: () => access.sessionSecret,
      stamp: () => access.credentialStamp(),
      notBefore: () => access.sessionsNotBefore()
    },
    { ttlMs: opts.sessionTtlMs, now: opts.now, revoked: opts.revokedSessions }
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
  const maxConcurrentLogins = opts.maxConcurrentLogins ?? 4
  let loginsRunning = 0
  let setupRunning = false
  let setupCode = opts.setupCode ?? null

  /**
   * Over HTTPS the cookie is `__Host-` and sign-out clears both names; over plain HTTP only the
   * plain name can be set (browsers refuse `Secure` cookies from an `http` origin).
   */
  const setSessionCookie = (req: FastifyRequest, reply: FastifyReply, value: string): void => {
    const secure = req.protocol === 'https'
    const names = !secure
      ? [SESSION_COOKIE]
      : value
        ? [SECURE_SESSION_COOKIE]
        : [SECURE_SESSION_COOKIE, SESSION_COOKIE]
    reply.header(
      'set-cookie',
      names.map((name) =>
        serializeCookie(name, value, {
          httpOnly: true,
          sameSite: 'Lax',
          path: '/',
          maxAge: value ? sessions.maxAgeSeconds : 0,
          secure
        })
      )
    )
  }
  const startSession = (req: FastifyRequest, reply: FastifyReply): void =>
    setSessionCookie(req, reply, sessions.issue())

  /**
   * Over HTTPS only `__Host-` is read: the plain name can be planted by a sibling subdomain or
   * a plain-HTTP response on the same host (cookie tossing), so it must not open a session.
   * Over plain HTTP both are read (a `__Host-` cookie can only have been set over HTTPS).
   */
  const sessionCookies = (req: FastifyRequest): string[] => {
    const cookies = parseCookies(req.headers.cookie)
    const names =
      req.protocol === 'https' ? [SECURE_SESSION_COOKIE] : [SECURE_SESSION_COOKIE, SESSION_COOKIE]
    return names
      .map((name) => cookies[name])
      .filter((token): token is string => token !== undefined)
  }

  /** The renewed cookie of the first valid session presented, when it is past half its life. */
  const renewedSession = (req: FastifyRequest): string | null => {
    for (const token of sessionCookies(req)) {
      if (sessions.verify(token)) return sessions.renewal(token)
    }
    return null
  }

  /**
   * Is the client on the local network? Fail-closed behind a proxy: a forwarding header from a
   * peer outside `BAKASUB_TRUST_PROXY` means `req.ip` is the proxy's (private) address, not the
   * visitor's; a trusted peer must say who the client is through `X-Forwarded-For` (the only
   * header Fastify reads into `req.ip`).
   */
  const fromLocalNetwork = (req: FastifyRequest): boolean => {
    const forwarded = FORWARDING_HEADERS.some((h) => req.headers[h] !== undefined)
    if (!forwarded) return isLocalAddress(req.ip)
    if (!trustedProxy(req.socket.remoteAddress)) {
      if (!proxyWarned) {
        proxyWarned = true
        transport.log?.warn(PROXY_WARNING)
      }
      return false
    }
    if (req.headers['x-forwarded-for'] === undefined) return false
    return isLocalAddress(req.ip)
  }

  /** May this browser use the UI right now? */
  const allowed = (req: FastifyRequest): boolean => {
    const settings = access.settings()
    if (!settings) return false
    if (settings.method === 'none') return true
    if (settings.required === 'disabledForLocalAddresses' && fromLocalNetwork(req)) return true
    return sessionCookies(req).some((token) => sessions.verify(token))
  }

  const rateLimited = (
    limiter: AuthRateLimiter,
    req: FastifyRequest,
    reply: FastifyReply
  ): FastifyReply | null => {
    const wait = limiter.retryAfterSeconds(rateLimitKey(req.ip))
    if (wait === null) return null
    return tooManyAttempts(reply, wait)
  }

  const tooManyAttempts = (reply: FastifyReply, wait: number): FastifyReply =>
    reply
      .header('retry-after', String(wait))
      .status(429)
      .send(failure('RATE_LIMITED', 'Too many authentication attempts'))

  app.addHook('onRequest', async (req, reply) => {
    const origin = checkOrigin(req)
    if (origin !== 'ok') {
      if (origin === 'scheme-mismatch') warnOriginScheme(req)
      return reply.status(403).send(failure('FORBIDDEN', 'Origin not allowed'))
    }
    if (req.method === 'OPTIONS') {
      return reply.status(204).send()
    }

    const scope = scopeFor(req)
    if (scope === 'public') return

    const presentedKey = extractPresentedApiKey(req)
    if (presentedKey !== null) {
      const limited = rateLimited(apiLimiter, req, reply)
      if (limited) return limited
      // Counted before the (async) check so parallel requests cannot all pass the limit.
      const key = rateLimitKey(req.ip)
      apiLimiter.recordFailure(key)
      const storedKey = await opts.getReadApiKey()
      if (!storedKey || !presentedKey || !timingSafeEqualText(presentedKey, storedKey)) {
        return reply.status(401).send(failure('UNAUTHORIZED', 'Invalid API key'))
      }
      apiLimiter.reset(key)
      if (scope === 'ui') {
        return reply.status(403).send(failure('FORBIDDEN', 'API key is read-only'))
      }
      return
    }

    if (!allowed(req)) {
      return reply.status(401).send(failure('UNAUTHORIZED', 'Authentication required'))
    }
    // Sliding session: a cookie past half of its life is swapped for a fresh one.
    if (access.settings()?.method === 'forms') {
      const renewed = renewedSession(req)
      if (renewed) setSessionCookie(req, reply, renewed)
    }
  })

  const api = app.withTypeProvider<ZodTypeProvider>()

  const sessionInfo = (req: FastifyRequest): AuthSessionInfo => {
    const settings = access.settings()
    return {
      authenticated: allowed(req),
      setupRequired: settings === null,
      method: settings?.method ?? null
    }
  }

  /**
   * User and password check shared by sign-in and Settings, behind the same per-IP limit.
   * `false` = the error reply is already sent. A boolean, not the reply: `FastifyReply` is
   * thenable, so awaiting a promise of it would resolve to `undefined`.
   */
  const checkPassword = async (
    req: FastifyRequest,
    reply: FastifyReply,
    username: string,
    password: string
  ): Promise<boolean> => {
    if (rateLimited(loginLimiter, req, reply)) return false
    if (loginsRunning >= maxConcurrentLogins) {
      tooManyAttempts(reply, 1)
      return false
    }
    // Counted before the slow check so parallel attempts cannot all pass the limit; a correct
    // password clears the bucket.
    const key = rateLimitKey(req.ip)
    loginLimiter.recordFailure(key)
    loginsRunning++
    let valid: boolean
    try {
      valid = await access.verify(username, password)
    } finally {
      loginsRunning--
    }
    if (!valid) {
      reply.status(401).send(failure('INVALID_CREDENTIALS', 'Invalid user name or password'))
      return false
    }
    loginLimiter.reset(key)
    return true
  }

  api.get(AUTH_SESSION_PATH, { config: { auth: 'public' } }, (req, reply) => {
    reply.header('cache-control', 'no-store')
    return { ok: true as const, data: sessionInfo(req) }
  })

  api.post(
    AUTH_SETUP_PATH,
    {
      config: { auth: 'public' },
      schema: { body: setupBody }
    },
    async (req, reply) => {
      if (access.settings() || setupRunning)
        return reply.status(409).send(failure('SETUP_DONE', 'Access is already set up'))
      // Whoever reaches the port first must not choose the access: the code is only in the log.
      const limited = rateLimited(loginLimiter, req, reply)
      if (limited) return limited
      const key = rateLimitKey(req.ip)
      const { method, required, username, password, setupCode: typed } = req.body
      if (!setupCode || !typed || !setupCodeMatches(typed, setupCode)) {
        loginLimiter.recordFailure(key)
        return reply.status(401).send(failure('INVALID_SETUP_CODE', 'Wrong or missing setup code'))
      }
      loginLimiter.reset(key)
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
      setupCode = null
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
      if (access.settings()?.method !== 'forms') {
        const limited = rateLimited(loginLimiter, req, reply)
        if (limited) return limited
        return reply.status(409).send(failure('INVALID_INPUT', 'Sign-in is not enabled'))
      }
      if (!(await checkPassword(req, reply, req.body.username, req.body.password))) return reply
      startSession(req, reply)
      return reply.status(200).send({ ok: true, data: { authenticated: true } })
    }
  )

  api.post(AUTH_LOGOUT_PATH, { config: { auth: 'public' } }, async (req, reply) => {
    // Every name presented is revoked, the plain one too over HTTPS: signing out must not leave
    // an older session usable over HTTP.
    const cookies = parseCookies(req.headers.cookie)
    const tokens = [cookies[SECURE_SESSION_COOKIE], cookies[SESSION_COOKIE]]
    try {
      await Promise.all(tokens.map((token) => sessions.revoke(token)))
    } catch (err) {
      // Refused in memory already; only a restart before the cookie expires would bring it back.
      transport.log?.warn(`could not save the sign-out: ${(err as Error).message}`)
    }
    revoked()
    setSessionCookie(req, reply, '')
    return reply.status(200).send({ ok: true, data: { authenticated: false } })
  })

  api.post(AUTH_LOGOUT_ALL_PATH, { config: { auth: 'ui' } }, async (req, reply) => {
    reply.header('cache-control', 'no-store')
    if (access.settings()?.method !== 'forms')
      return reply.status(409).send(failure('INVALID_INPUT', 'Sign-in is not enabled'))
    const now = opts.now?.() ?? Date.now()
    await access.signOutEverywhere(now)
    revoked()
    // Issued at `now`, not before it: whoever clicked stays signed in.
    startSession(req, reply)
    return reply.status(200).send({ ok: true, data: { authenticated: true } })
  })

  api.get(AUTH_CONFIG_PATH, { config: { auth: 'ui' } }, (_req, reply) => {
    reply.header('cache-control', 'no-store')
    return { ok: true as const, data: access.settings() }
  })

  api.put(
    AUTH_CONFIG_PATH,
    { config: { auth: 'ui' }, schema: { body: configUpdateBody } },
    async (req, reply) => {
      reply.header('cache-control', 'no-store')
      const { currentPassword, ...input } = req.body
      // A stolen cookie or the local-network exception must not lock the owner out or turn
      // sign-in off: while sign-in is on, every change needs the saved password.
      const current = access.settings()
      if (current?.method === 'forms') {
        if (!currentPassword)
          return reply
            .status(401)
            .send(failure('INVALID_CREDENTIALS', 'The current password is required'))
        if (!(await checkPassword(req, reply, current.username ?? '', currentPassword)))
          return reply
      }
      try {
        await access.update(input)
      } catch (err) {
        if (err instanceof AuthConfigError)
          return reply.status(400).send(failure('INVALID_INPUT', err.message))
        throw err
      }
      // A new user or password signs every browser out; this one gets a fresh session.
      revoked()
      if (input.method === 'forms') startSession(req, reply)
      return reply.status(200).send({ ok: true, data: access.settings() })
    }
  )

  return {
    allowed,
    onRevoke: (listener) => {
      revokeListeners.push(listener)
    }
  }
}
