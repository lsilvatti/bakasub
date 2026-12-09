import Fastify, { type FastifyInstance } from 'fastify'
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider
} from 'fastify-type-provider-zod'
import { z } from 'zod'
import type { EventBus } from '../../main/events/event-bus'
import type { ScopedLogger } from '../../main/logging/logger'
import { runOperation, type OperationContext, type OperationRegistry } from '../../main/operations'
import {
  EVENT_CHANNELS,
  type EventChannel,
  type IpcError,
  type IpcResult
} from '../../shared/ipc-contract'
import { EventStreams, type EventStreamLimits } from './event-stream'
import { createHostPolicy } from './allowed-host'
import { registerAuth, type AuthOptions } from './auth'
import { rateLimitKey } from './rate-key'
import type { ReadRouteRegistry } from './read-route-registry'

export interface HttpServerOptions {
  operations: OperationRegistry
  events: Pick<EventBus, 'subscribe'>
  version: string
  /** Scope of everything the HTTP layer logs. */
  log: ScopedLogger
  /**
   * Per call, from the raw body: no native dialogs on a server, so the picker returns what the
   * browser's volume browser sent (`selectionPicker`), or rejects (`headlessFilePicker`).
   */
  context: (body: unknown) => OperationContext
  /** Authentication, session cookies, rate limiting, and Origin/CORS policy. */
  auth?: AuthOptions
  heartbeatMs?: number
  /** Last `/api/events` stream closed: reset per-viewer state such as the log watch count. */
  onNoStreams?: () => void
  /** Caps on `/api/events` (`DEFAULT_EVENT_STREAM_LIMITS` for what is not given). */
  eventStreamLimits?: Partial<EventStreamLimits>
  /**
   * `BAKASUB_TRUST_PROXY`: proxies whose `X-Forwarded-For` sets `req.ip` (rate limiting, local
   * network check). Empty = trust none, `req.ip` is the socket peer, and a forwarding header
   * turns the local network exception off (`registerAuth`).
   */
  trustProxy?: string[]
  /**
   * `BAKASUB_ALLOWED_HOSTS`: extra `Host` names accepted (a reverse proxy's domain). IPs,
   * `localhost`, dotless names and home suffixes are always accepted (`allowed-host.ts`).
   */
  allowedHosts?: string[]
  /** Versioned read-only routes mounted under `/api/v1` via `ReadRouteRegistry`. */
  readRoutes?: ReadRouteRegistry
  /** Extra routes (web UI, volume browser, artwork), registered after the API. */
  routes?: (app: FastifyInstance) => Promise<void>
}

/** Room for the largest payloads (preset import, glossaries) without inviting abuse. */
const BODY_LIMIT = 4 * 1024 * 1024

/**
 * HTTP status for a result envelope. The body is always the same `IpcResult` the desktop's
 * IPC returns, so the web adapter of `window.api` (#45) only reads the body.
 */
export function statusFor(result: IpcResult<unknown>): number {
  if (result.ok) return 200
  if (result.error.code === 'INVALID_INPUT') return 400
  if (result.error.code === 'UNAUTHORIZED') return 401
  if (result.error.code === 'FORBIDDEN') return 403
  if (result.error.code === 'RATE_LIMITED') return 429
  if (result.error.code === 'INTERNAL') return 500
  return 422
}

const failure = (code: IpcError['code'], message: string): IpcResult<never> => ({
  ok: false,
  error: { code, message }
})

function parseChannels(raw: string | undefined): Set<EventChannel> | null {
  if (!raw) return null
  const known = new Set<string>(EVENT_CHANNELS)
  return new Set(
    raw
      .split(',')
      .map((c) => c.trim())
      .filter((c): c is EventChannel => known.has(c))
  )
}

/**
 * Transport adapter of the operations registry, the HTTP twin of `ipc/register.ts`:
 *
 * - `GET /healthz`: liveness for Docker and orchestrators.
 * - `POST /api/invoke/:channel`: JSON payload in, `IpcResult` envelope out.
 * - `GET /api/events[?channels=a,b]`: the event bus as Server-Sent Events.
 *
 * No authentication yet (#46 hooks `onRequest`); read-only routes come as a plugin (#47).
 */
export function createHttpServer(o: HttpServerOptions): FastifyInstance {
  const app = Fastify({
    logger: false,
    bodyLimit: BODY_LIMIT,
    trustProxy: o.trustProxy?.length ? o.trustProxy : false
  })
  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)

  const streams = new EventStreams(
    o.events,
    o.heartbeatMs,
    o.eventStreamLimits,
    o.log,
    o.onNoStreams
  )
  app.addHook('preClose', async () => streams.closeAll())

  app.addHook('onResponse', async (req, reply) => {
    o.log.debug(
      `${req.method} ${req.url} -> ${reply.statusCode} (${reply.elapsedTime.toFixed(0)} ms)`
    )
  })

  app.setErrorHandler((err: { statusCode?: number; message: string }, _req, reply) => {
    const status = err.statusCode ?? 500
    if (status >= 500) o.log.error('request failed', err)
    const body =
      status < 500
        ? failure('INVALID_INPUT', err.message)
        : failure('INTERNAL', 'Internal server error')
    return reply.status(status).send(body)
  })

  app.setNotFoundHandler((req, reply) =>
    reply.status(404).send(failure('INVALID_INPUT', `Not found: ${req.method} ${req.url}`))
  )

  // DNS rebinding: before any route, public ones and the static frontend included.
  const hostAllowed = createHostPolicy(o.allowedHosts)
  app.addHook('onRequest', async (req, reply) => {
    if (!hostAllowed(req.headers.host)) {
      o.log.warn(`rejected Host header: ${JSON.stringify(req.headers.host ?? null)}`)
      return reply.status(403).send(failure('FORBIDDEN', 'Host not allowed'))
    }
  })

  const api = app.withTypeProvider<ZodTypeProvider>()

  const auth = o.auth ? registerAuth(app, o.auth, { trustProxy: o.trustProxy, log: o.log }) : null
  auth?.onRevoke(() => streams.revalidate())

  // Liveness only: the version stays out of anonymous responses (it is on `/api/v1/health`).
  api.get('/healthz', { config: { auth: 'public' } }, () => ({ status: 'ok' as const }))

  api.post(
    '/api/invoke/:channel',
    { schema: { params: z.object({ channel: z.string().min(1).max(64) }) } },
    async (req, reply) => {
      const op = o.operations.find(req.params.channel)
      if (!op)
        return reply
          .status(404)
          .send(failure('INVALID_INPUT', `Unknown operation: ${req.params.channel}`))
      const result = await runOperation(op, req.body, o.context(req.body), o.log, {
        maskInternal: true
      })
      return reply.status(statusFor(result)).send(result)
    }
  )

  api.get(
    '/api/events',
    { schema: { querystring: z.object({ channels: z.string().max(512).optional() }) } },
    (req, reply) => {
      const client = rateLimitKey(req.ip)
      const refusal = streams.refusal(client)
      if (refusal) {
        o.log.warn(`refused event stream from ${client}: ${refusal} limit reached`)
        void reply
          .header('retry-after', '30')
          .status(refusal === 'global' ? 503 : 429)
          .send(failure('RATE_LIMITED', 'Too many open event streams'))
        return
      }
      // Headers set by `onRequest` (the renewed session cookie) are on the reply, which
      // `hijack()` bypasses: hand them to the raw response.
      const headers = reply.getHeaders()
      reply.hijack()
      streams.attach(reply.raw, parseChannels(req.query.channels), {
        client,
        headers,
        allowed: auth ? () => auth.allowed(req) : undefined
      })
    }
  )

  if (o.readRoutes) o.readRoutes.mount(app, '/api/v1')

  if (o.routes) void app.register(o.routes)

  return app
}
