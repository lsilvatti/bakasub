import type { FastifyInstance, InjectOptions } from 'fastify'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { AppError } from '../../main/errors'
import { createEventBus } from '../../main/events/event-bus'
import { INTERNAL_ERROR_MESSAGE, OperationRegistry } from '../../main/operations'
import { defineOperation } from '../../main/operations/operation'
import { headlessFilePicker } from '../platform/headless-ports'
import { createHttpServer, statusFor } from './create-http-server'

const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }

function server(extra: { trustProxy?: string[] } = {}): FastifyInstance {
  const operations = new OperationRegistry([
    defineOperation('jobs:get', {
      input: z.object({ id: z.string() }),
      handle: ({ id }) => {
        if (id === 'missing') throw new AppError('JOB_NOT_FOUND', 'no such job')
        if (id === 'crash') throw new Error('kaboom')
        return { id } as never
      }
    }),
    defineOperation('logs:export', {
      handle: async (_input, ctx) => ({
        path: await ctx.files.saveFile({ defaultPath: 'x', filters: [] })
      })
    })
  ])
  return createHttpServer({
    operations,
    events: createEventBus(),
    version: '1.2.3',
    log,
    context: () => ({ files: headlessFilePicker }),
    ...extra,
    routes: async (app) => {
      app.get('/ip', (req) => ({ ip: req.ip }))
    }
  })
}

const post = (url: string, payload?: unknown): InjectOptions => ({
  method: 'POST' as const,
  url,
  ...(payload === undefined ? {} : { payload: payload as object })
})

describe('createHttpServer', () => {
  it('believes X-Forwarded-For only from a proxy in BAKASUB_TRUST_PROXY', async () => {
    const xff = { 'x-forwarded-for': '203.0.113.9' }
    const direct = await server().inject({ url: '/ip', headers: xff })
    expect(direct.json()).toEqual({ ip: '127.0.0.1' })
    const proxied = await server({ trustProxy: ['127.0.0.1'] }).inject({ url: '/ip', headers: xff })
    expect(proxied.json()).toEqual({ ip: '203.0.113.9' })
    const other = await server({ trustProxy: ['10.0.0.0/8'] }).inject({ url: '/ip', headers: xff })
    expect(other.json()).toEqual({ ip: '127.0.0.1' })
  })

  it('maps the envelope to HTTP status codes', async () => {
    const app = server()
    const ok = await app.inject(post('/api/invoke/jobs:get', { id: 'a' }))
    expect([ok.statusCode, ok.json()]).toEqual([200, { ok: true, data: { id: 'a' } }])

    const domain = await app.inject(post('/api/invoke/jobs:get', { id: 'missing' }))
    expect([domain.statusCode, domain.json().error.code]).toEqual([422, 'JOB_NOT_FOUND'])

    const crash = await app.inject(post('/api/invoke/jobs:get', { id: 'crash' }))
    expect([crash.statusCode, crash.json().error.code]).toEqual([500, 'INTERNAL'])
    // The cause stays in the log: a browser on the network only learns where to look.
    expect(crash.json().error.message).toBe(INTERNAL_ERROR_MESSAGE)
    expect(crash.body).not.toContain('kaboom')

    const invalid = await app.inject(post('/api/invoke/jobs:get', { id: 1 }))
    expect([invalid.statusCode, invalid.json().error.code]).toEqual([400, 'INVALID_INPUT'])

    const unknown = await app.inject(post('/api/invoke/jobs:nope'))
    expect(unknown.statusCode).toBe(404)
    await app.close()
  })

  it('answers dialogs with NOT_AVAILABLE_ON_SERVER', async () => {
    const app = server()
    const res = await app.inject(post('/api/invoke/logs:export'))
    expect([res.statusCode, res.json().error.code]).toEqual([422, 'NOT_AVAILABLE_ON_SERVER'])
    await app.close()
  })

  it('serves /healthz and a JSON 404 elsewhere', async () => {
    const app = server()
    const health = await app.inject({ method: 'GET', url: '/healthz' })
    expect(health.json()).toEqual({ status: 'ok' })
    const missing = await app.inject({ method: 'GET', url: '/nothing' })
    expect([missing.statusCode, missing.json().ok]).toEqual([404, false])
    const broken = await app.inject({
      method: 'POST',
      url: '/api/invoke/jobs:get',
      headers: { 'content-type': 'application/json' },
      payload: '{"id":'
    })
    expect([broken.statusCode, broken.json().error.code]).toEqual([400, 'INVALID_INPUT'])
    await app.close()
  })

  it('keeps statusFor stable', () => {
    expect(statusFor({ ok: false, error: { code: 'FORBIDDEN', message: '' } })).toBe(403)
  })
})
