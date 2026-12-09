import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FastifyInstance, LightMyRequestResponse } from 'fastify'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { PresetRepository } from '../../main/database/repositories/preset.repository'
import { openTestDatabase } from '../../main/database/test-db'
import { createEventBus } from '../../main/events/event-bus'
import { OperationRegistry } from '../../main/operations'
import { defineOperation } from '../../main/operations/operation'
import { PresetService } from '../../main/presets/preset.service'
import { MAX_PRESET_FILE_BYTES } from '../../shared/web-api'
import { selectionOf, selectionPicker } from '../files/selection-picker'
import { VolumeRoots } from '../files/volume-roots'
import { createHttpServer } from './create-http-server'
import { WEB_CSP, registerWebRoutes } from './web-routes'

const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() }

describe('web routes', () => {
  let base: string
  let media: string
  let logFile: string
  let app: FastifyInstance
  let db: Awaited<ReturnType<typeof openTestDatabase>>
  let presets: PresetService
  const artwork = {
    get: vi.fn(async (size: string, file: string) => {
      if (file === 'gone.jpg') throw new Error('offline')
      const path = join(base, `${size}_${file}`)
      writeFileSync(path, 'IMG')
      return { path, contentType: 'image/jpeg' }
    })
  }
  const arrArtwork = {
    get: vi.fn(async (service: string, id: number, kind: string) => {
      if (service === 'sonarr' && id === 12 && kind === 'poster') {
        const path = join(base, 'sonarr_12_poster.jpg')
        writeFileSync(path, 'SONARR_IMG')
        return { path, contentType: 'image/jpeg' }
      }
      if (service === 'radarr' && id === 77 && kind === 'fanart') {
        throw new Error('radarr offline')
      }
      return null
    })
  }

  beforeAll(async () => {
    base = mkdtempSync(join(tmpdir(), 'bakasub-web-'))
    const web = join(base, 'web')
    media = join(base, 'media')
    logFile = join(base, 'main.log')
    mkdirSync(join(web, 'assets'), { recursive: true })
    mkdirSync(join(media, 'Show'), { recursive: true })
    writeFileSync(join(web, 'index.html'), '<!doctype html><div id="root"></div>')
    writeFileSync(join(web, 'assets', 'index-abc.js'), 'console.log(1)')
    writeFileSync(join(base, 'outside.txt'), 'secret')
    writeFileSync(join(media, 'Show', 'ep1.mkv'), 'x')
    writeFileSync(
      logFile,
      `${JSON.stringify({ time: '2026-12-02T10:00:00.000Z', level: 'info', scope: 'app', msg: 'booted' })}\n`
    )
    db = await openTestDatabase()
    presets = new PresetService(new PresetRepository(db.db), { isInUse: () => false })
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
      routes: (instance) =>
        registerWebRoutes(instance, {
          webDir: web,
          roots,
          artwork,
          arrArtwork,
          presets,
          logs: { file: () => logFile, keep: 3 },
          log
        })
    })
    await app.ready()
  })
  afterAll(async () => {
    await app.close()
    await db.close()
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
    const filtered = await app.inject({
      url: `/api/fs/list?path=${encodeURIComponent(join(media, 'Show'))}&show=media&query=nope`
    })
    expect(filtered.json()).toMatchObject({ ok: true, data: { entries: [], truncated: false } })
    const matched = await app.inject({
      url: `/api/fs/list?path=${encodeURIComponent(join(media, 'Show'))}&show=media&query=EP1`
    })
    expect(matched.json()).toMatchObject({ ok: true, data: { entries: [{ name: 'ep1.mkv' }] } })
    const tooLong = await app.inject({
      url: `/api/fs/list?path=${encodeURIComponent(media)}&query=${'a'.repeat(257)}`
    })
    expect(tooLong.statusCode).toBe(400)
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

  it('serves Sonarr/Radarr artwork via /artwork/<service>/<id>/<kind> and rejects unknown IDs', async () => {
    const ok = await app.inject({ url: '/artwork/sonarr/12/poster' })
    expect(ok.statusCode).toBe(200)
    expect(ok.headers['content-type']).toBe('image/jpeg')
    expect(ok.headers['cache-control']).toContain('max-age')
    expect(ok.body).toBe('SONARR_IMG')
    expect(arrArtwork.get).toHaveBeenCalledWith('sonarr', 12, 'poster')

    expect((await app.inject({ url: '/artwork/sonarr/999/poster' })).statusCode).toBe(404)
    expect((await app.inject({ url: '/artwork/sonarr/12/banner' })).statusCode).toBe(404)
    expect((await app.inject({ url: '/artwork/sonarr/0/poster' })).statusCode).toBe(404)
    expect((await app.inject({ url: '/artwork/radarr/77/fanart' })).statusCode).toBe(502)
  })

  it('exports presets as a downloadable JSON file without writing to disk', async () => {
    const custom = await presets.create({
      name: 'Série 日本語',
      mediaType: 'series',
      temperature: 0.35,
      prompt: 'Natural.',
      glossary: []
    })
    const res = await app.inject({
      method: 'POST',
      url: '/api/presets/export',
      payload: { ids: [custom.id] }
    })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('application/json')
    expect(res.headers['content-disposition']).toContain('attachment; filename=')
    expect(res.headers['content-disposition']).toContain(
      `filename*=UTF-8''${encodeURIComponent('Série 日本語.json')}`
    )
    expect(res.headers['x-preset-count']).toBe('1')
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.json()).toMatchObject({
      format: 'bakasub-presets',
      version: 1,
      presets: [{ name: 'Série 日本語' }]
    })

    const missing = await app.inject({
      method: 'POST',
      url: '/api/presets/export',
      payload: { ids: ['nope'] }
    })
    expect(missing.statusCode).toBe(422)
    expect(missing.json()).toMatchObject({ ok: false, error: { code: 'PRESET_NOT_FOUND' } })

    const empty = await app.inject({
      method: 'POST',
      url: '/api/presets/export',
      payload: { ids: [] }
    })
    expect(empty.statusCode).toBe(400)
  })

  it('imports uploaded presets with size limit, Zod validation and conflict policy', async () => {
    const payload = JSON.stringify({
      format: 'bakasub-presets',
      version: 1,
      presets: [
        { name: 'Series', mediaType: 'series', temperature: 0.3, prompt: 'Keep.', glossary: [] },
        { name: 'Fresh Preset', mediaType: 'anime', temperature: 0.4, prompt: 'JP.', glossary: [] },
        { name: ' ', mediaType: 'movie', temperature: 0.3, prompt: '', glossary: [] }
      ]
    })

    const renamed = await app.inject({
      method: 'POST',
      url: '/api/presets/import',
      payload: { text: payload, onConflict: 'rename', fileName: '../../import.json' }
    })
    expect(renamed.statusCode).toBe(200)
    expect(renamed.json()).toMatchObject({
      ok: true,
      data: {
        path: 'import.json',
        imported: [{ name: 'Series (imported)' }, { name: 'Fresh Preset' }],
        skipped: [{ index: 2 }]
      }
    })

    const skipped = await app.inject({
      method: 'POST',
      url: '/api/presets/import',
      payload: { text: payload, onConflict: 'skip' }
    })
    expect(skipped.statusCode).toBe(200)
    expect(skipped.json()).toMatchObject({
      ok: true,
      data: {
        path: 'presets.json',
        imported: [],
        skipped: [
          { index: 0, name: 'Series', reason: 'name-taken' },
          { index: 1, name: 'Fresh Preset', reason: 'name-taken' },
          { index: 2 }
        ]
      }
    })

    const tooLarge = await app.inject({
      method: 'POST',
      url: '/api/presets/import',
      payload: { text: 'x'.repeat(MAX_PRESET_FILE_BYTES + 1) }
    })
    expect(tooLarge.statusCode).toBe(422)
    expect(tooLarge.json()).toMatchObject({ ok: false, error: { code: 'INVALID_PRESET_FILE' } })

    const notJson = await app.inject({
      method: 'POST',
      url: '/api/presets/import',
      payload: { text: '{broken' }
    })
    expect(notJson.statusCode).toBe(422)
    expect(notJson.json()).toMatchObject({ ok: false, error: { code: 'INVALID_PRESET_FILE' } })
  })

  it('exports redacted logs as a downloadable file', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/logs/export' })
    expect(res.statusCode).toBe(200)
    expect(res.headers['content-type']).toContain('text/plain')
    expect(res.headers['content-disposition']).toMatch(
      /^attachment; filename="bakasub-logs-\d{4}-\d{2}-\d{2}\.log"/
    )
    expect(res.headers['cache-control']).toBe('no-store')
    expect(res.body).toContain('"msg":"booted"')
  })
})
