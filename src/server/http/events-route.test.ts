import type { FastifyInstance } from 'fastify'
import { get, type IncomingMessage } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEventBus, type EventBus } from '../../main/events/event-bus'
import { OperationRegistry } from '../../main/operations'
import { headlessFilePicker } from '../platform/headless-ports'
import { memoryAccess } from './auth-test-support'
import { createHttpServer } from './create-http-server'
import type { EventStreamLimits } from './event-stream'

const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }
const CREDENTIALS = { username: 'admin', password: 'password123' }
const DAY = 24 * 60 * 60 * 1000

interface Harness {
  app: FastifyInstance
  bus: EventBus
  port: number
  clock: { now: number }
}

const running: FastifyInstance[] = []
const clients: IncomingMessage[] = []

afterEach(async () => {
  for (const res of clients.splice(0)) res.destroy()
  for (const app of running.splice(0)) await app.close()
})

async function start(limits: Partial<EventStreamLimits> = {}): Promise<Harness> {
  const bus = createEventBus()
  const clock = { now: Date.UTC(2026, 0, 1) }
  const app = createHttpServer({
    operations: new OperationRegistry([]),
    events: bus,
    version: '1.0.0',
    log,
    context: () => ({ files: headlessFilePicker }),
    eventStreamLimits: limits,
    auth: {
      access: memoryAccess(),
      getReadApiKey: async () => null,
      now: () => clock.now
    }
  })
  running.push(app)
  await app.listen({ host: '127.0.0.1', port: 0 })
  return { app, bus, port: (app.server.address() as AddressInfo).port, clock }
}

async function login(h: Harness): Promise<string> {
  const res = await h.app.inject({ method: 'POST', url: '/api/auth/login', payload: CREDENTIALS })
  expect(res.statusCode).toBe(200)
  return cookieOf(res.headers['set-cookie'])
}

function cookieOf(raw: string | string[] | number | undefined): string {
  const list = Array.isArray(raw) ? raw : raw ? [String(raw)] : []
  return list[0].split(';')[0]
}

/** Opens `/api/events` over a real socket and resolves on the response head. */
function openStream(port: number, cookie?: string): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const req = get(
      {
        host: '127.0.0.1',
        port,
        path: '/api/events',
        headers: cookie ? { cookie } : {}
      },
      (res) => {
        clients.push(res)
        resolve(res)
      }
    )
    req.on('error', reject)
  })
}

const ended = (res: IncomingMessage): Promise<void> =>
  new Promise((resolve) => {
    if (res.complete || res.destroyed) return resolve()
    res.on('end', () => resolve())
    res.on('close', () => resolve())
    res.resume()
  })

const bodyOf = (res: IncomingMessage): Promise<string> =>
  new Promise((resolve) => {
    let text = ''
    res.setEncoding('utf8')
    res.on('data', (chunk: string) => (text += chunk))
    res.on('end', () => resolve(text))
  })

describe('GET /api/events', () => {
  it('refuses streams past the per-client (429) and global (503) caps without holding sockets', async () => {
    const perClient = await start({ maxPerClient: 2, maxStreams: 10 })
    const cookie = await login(perClient)
    const [a, b] = await Promise.all([
      openStream(perClient.port, cookie),
      openStream(perClient.port, cookie)
    ])
    expect([a.statusCode, b.statusCode]).toEqual([200, 200])
    const refused = await openStream(perClient.port, cookie)
    expect(refused.statusCode).toBe(429)
    expect(refused.headers['retry-after']).toBe('30')
    expect(JSON.parse(await bodyOf(refused)).error.code).toBe('RATE_LIMITED')

    // A closed stream frees its slot.
    a.destroy()
    await ended(a)
    await vi.waitFor(async () => {
      const again = await openStream(perClient.port, cookie)
      expect(again.statusCode).toBe(200)
    })

    const global = await start({ maxPerClient: 10, maxStreams: 1 })
    const globalCookie = await login(global)
    expect((await openStream(global.port, globalCookie)).statusCode).toBe(200)
    const full = await openStream(global.port, globalCookie)
    expect(full.statusCode).toBe(503)
    await bodyOf(full)
  })

  it('delivers the renewed sliding-session cookie on the stream response', async () => {
    const h = await start()
    const cookie = await login(h)
    const fresh = await openStream(h.port, cookie)
    expect(fresh.headers['set-cookie']).toBeUndefined()

    h.clock.now += 4 * DAY
    const renewed = await openStream(h.port, cookie)
    expect(renewed.statusCode).toBe(200)
    expect(renewed.headers['content-type']).toBe('text/event-stream; charset=utf-8')
    const next = cookieOf(renewed.headers['set-cookie'])
    expect(next).toMatch(/^bakasub_session=v2\./)
    expect(next).not.toBe(cookie)
  })

  it('drops a client that stops reading once its buffer passes the limit', async () => {
    const h = await start({ maxBufferedBytes: 64 * 1024, maxPerClient: 1 })
    const cookie = await login(h)
    const slow = await openStream(h.port, cookie)
    slow.pause()
    const big = 'x'.repeat(64 * 1024)
    // Enough to fill the kernel's socket buffers on loopback, then the stream's own.
    for (let i = 0; i < 1024 && !slow.destroyed; i++) {
      h.bus.emit('sidecars:changed', big as never)
      if (i % 64 === 0) await new Promise((r) => setImmediate(r))
    }
    await vi.waitFor(() =>
      expect(log.warn).toHaveBeenCalledWith(expect.stringMatching(/dropped a slow event stream/))
    )
    // The slot is free again: with one stream per client, a new one is accepted.
    const next = await openStream(h.port, cookie)
    expect(next.statusCode).toBe(200)
  })

  it('ends the streams of a session on sign-out, and every stream on sign out everywhere', async () => {
    const h = await start()
    const mine = await login(h)
    const other = await login(h)
    const myStream = await openStream(h.port, mine)
    const otherStream = await openStream(h.port, other)

    const logout = await h.app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { cookie: mine }
    })
    expect(logout.statusCode).toBe(200)
    await ended(myStream)
    expect(otherStream.destroyed || otherStream.complete).toBe(false)

    h.clock.now += 1000
    const all = await h.app.inject({
      method: 'POST',
      url: '/api/auth/logout-all',
      headers: { cookie: other }
    })
    expect(all.statusCode).toBe(200)
    await ended(otherStream)
  })

  it('ends every stream when the password changes', async () => {
    const h = await start()
    const cookie = await login(h)
    const stream = await openStream(h.port, cookie)
    const res = await h.app.inject({
      method: 'PUT',
      url: '/api/auth/config',
      headers: { cookie },
      payload: {
        method: 'forms',
        required: 'enabled',
        username: 'admin',
        password: 'a-brand-new-password',
        currentPassword: CREDENTIALS.password
      }
    })
    expect(res.statusCode).toBe(200)
    await ended(stream)
  })
})
