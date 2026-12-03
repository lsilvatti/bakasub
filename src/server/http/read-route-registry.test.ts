import { fixedAdminToken } from './admin-token'
import { describe, expect, it, vi } from 'vitest'
import { z } from 'zod'
import { createEventBus } from '../../main/events/event-bus'
import { OperationRegistry } from '../../main/operations'
import { headlessFilePicker } from '../platform/headless-ports'
import { createHttpServer } from './create-http-server'
import { defineReadRoute, ReadRouteRegistry } from './read-route-registry'

const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }

describe('ReadRouteRegistry', () => {
  it('rejects duplicate or malformed route paths', () => {
    const route = defineReadRoute({ path: '/ping', handle: () => ({ pong: true }) })
    const registry = new ReadRouteRegistry([route])
    expect(registry.has('/ping')).toBe(true)
    expect(registry.list()).toHaveLength(1)

    expect(() => registry.register(route)).toThrow(/Duplicate read-only route/)
    expect(() => defineReadRoute({ path: '/bad/', handle: () => ({}) })).toThrow()
    expect(() => defineReadRoute({ path: '/bad?a=1', handle: () => ({}) })).toThrow()
    expect(() => defineReadRoute({ path: '/bad/../x', handle: () => ({}) })).toThrow()
    expect(() =>
      defineReadRoute({ path: 'relative' as `/${string}`, handle: () => ({}) })
    ).toThrow()
  })

  it('mounts registered GET routes under /api/v1 with readonly auth and validates query schemas', async () => {
    const registry = new ReadRouteRegistry([
      defineReadRoute({
        path: '/custom',
        query: z.object({ count: z.coerce.number().int().min(1).max(10).default(3) }),
        handle: ({ count }) => ({ itemsCount: count })
      })
    ])

    const app = createHttpServer({
      operations: new OperationRegistry([]),
      events: createEventBus(),
      version: '1.0.0',
      log,
      context: () => ({ files: headlessFilePicker }),
      auth: {
        adminToken: fixedAdminToken('admin-tok'),
        getReadApiKey: async () => 'bsk_ro_test_key'
      },
      readRoutes: registry
    })

    const unauth = await app.inject({ method: 'GET', url: '/api/v1/custom' })
    expect(unauth.statusCode).toBe(401)

    const ok = await app.inject({
      method: 'GET',
      url: '/api/v1/custom?count=5',
      headers: { 'x-api-key': 'bsk_ro_test_key' }
    })
    expect(ok.statusCode).toBe(200)
    expect(ok.json()).toEqual({ itemsCount: 5 })

    const invalid = await app.inject({
      method: 'GET',
      url: '/api/v1/custom?count=99',
      headers: { 'x-api-key': 'bsk_ro_test_key' }
    })
    expect(invalid.statusCode).toBe(400)
    expect(invalid.json()).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } })

    const writeAttempt = await app.inject({
      method: 'POST',
      url: '/api/v1/custom',
      headers: { 'x-api-key': 'bsk_ro_test_key' }
    })
    expect(writeAttempt.statusCode).toBe(403)

    await app.close()
  })
})
