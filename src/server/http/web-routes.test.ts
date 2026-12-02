import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createEventBus } from '../../main/events/event-bus'
import { OperationRegistry } from '../../main/operations'
import { defineOperation } from '../../main/operations/operation'
import { selectionOf, selectionPicker } from '../files/selection-picker'
import { VolumeRoots } from '../files/volume-roots'
import { createHttpServer } from './create-http-server'
import { WEB_CSP, registerWebRoutes } from './web-routes'

const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }

describe('web routes', () => {
  let base: string
  let media: string
  let app: FastifyInstance
  const artwork = {
    get: vi.fn(async (size: string, file: string) => {
      if (file === 'gone.jpg') throw new Error('offline')
      const path = join(base, `${size}_${file}`)
      writeFileSync(path, 'IMG')
      return { path, contentType: 'image/jpeg' }
    })
  }

  beforeAll(async () => {
    base = mkdtempSync(join(tmpdir(), 'bakasub-web-'))
    const web = join(base, 'web')
    media = join(base, 'media')
    mkdirSync(join(web, 'assets'), { recursive: true })
    mkdirSync(join(media, 'Show'), { recursive: true })
    writeFileSync(join(web, 'index.html'), '<!doctype html><div id="root"></div>')
    writeFileSync(join(web, 'assets', 'index-abc.js'), 'console.log(1)')
    writeFileSync(join(base, 'outside.txt'), 'secret')
    writeFileSync(join(media, 'Show', 'ep1.mkv'), 'x')
    const { roots } = await VolumeRoots.open([media])
    app = createHttpServer({
      operations: new OperationRegistry([
        defineOperation('dialog:open-folder', {
          handle: async (_req, ctx) => ({ path: await ctx.files.openDirectory() })
        })
      ]),
      events: createEventBus(),
      version: '1.0.0',
      log,
      context: (body) => ({ files: selectionPicker(roots, selectionOf(body)) }),
      routes: (instance) => registerWebRoutes(instance, { webDir: web, roots, artwork, log })
    })
    await app.ready()
  })
  afterAll(async () => {
    await app.close()
    rmSync(base, { recursive: true, force: true })
  })

  it('serves the renderer build with the CSP; assets are immutable', async () => {
    const page = await app.inject({ url: '/' })
    expect(page.statusCode).toBe(200)
    expect(page.headers['content-type']).toContain('text/html')
    expect(page.headers['content-security-policy']).toBe(WEB_CSP)
    expect(page.headers['cache-control']).toBe('no-cache')
    const js = await app.inject({ url: '/assets/index-abc.js' })
    expect(js.statusCode).toBe(200)
    expect(js.headers['content-type']).toContain('text/javascript')
    expect(js.headers['cache-control']).toContain('immutable')
  })

  it('never serves files outside the build', async () => {
    for (const url of ['/../outside.txt', '/assets/..%2f..%2foutside.txt', '/%2e%2e/outside.txt'])
      expect((await app.inject({ url })).statusCode).toBe(404)
    const api = await app.inject({ url: '/api/nope' })
    expect(api.statusCode).toBe(404)
    expect(api.json()).toMatchObject({ ok: false, error: { code: 'INVALID_INPUT' } })
  })

  it('lists the mounted roots and refuses paths outside them', async () => {
    const top = await app.inject({ url: '/api/fs/list' })
    expect(top.json()).toMatchObject({ ok: true, data: { path: null, entries: [{ path: media }] } })
    const show = await app.inject({
      url: `/api/fs/list?path=${encodeURIComponent(join(media, 'Show'))}&show=media`
    })
    expect(show.json()).toMatchObject({ ok: true, data: { entries: [{ name: 'ep1.mkv' }] } })
    const out = await app.inject({ url: `/api/fs/list?path=${encodeURIComponent(base)}` })
    expect(out.statusCode).toBe(422)
    expect(out.json()).toMatchObject({ ok: false, error: { code: 'INVALID_PATH' } })
    expect((await app.inject({ url: '/api/fs/list?show=exe' })).statusCode).toBe(400)
  })

  it('takes the dialog selection from the body, checked against the roots', async () => {
    const pick = (selection: unknown): Promise<LightMyRequestResponse> =>
      app.inject({ method: 'POST', url: '/api/invoke/dialog:open-folder', payload: { selection } })
    expect((await pick(join(media, 'Show'))).json()).toEqual({
      ok: true,
      data: { path: join(media, 'Show') }
    })
    const outside = await pick(base)
    expect(outside.statusCode).toBe(422)
    expect(outside.json()).toMatchObject({ ok: false, error: { code: 'INVALID_PATH' } })
  })

  it('serves TMDB artwork from the cache', async () => {
    const img = await app.inject({ url: '/artwork/tmdb/w342/abc.jpg' })
    expect(img.statusCode).toBe(200)
    expect(img.headers['content-type']).toBe('image/jpeg')
    expect(img.body).toBe('IMG')
    expect(artwork.get).toHaveBeenCalledWith('w342', 'abc.jpg')
    expect((await app.inject({ url: '/artwork/tmdb/w9999/abc.jpg' })).statusCode).toBe(404)
    expect((await app.inject({ url: '/artwork/tmdb/w342/../x.jpg' })).statusCode).toBe(404)
    expect((await app.inject({ url: '/artwork/tmdb/w342/gone.jpg' })).statusCode).toBe(502)
  })
})
