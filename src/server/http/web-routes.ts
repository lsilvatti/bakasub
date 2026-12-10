import { Readable } from 'node:stream'
import { readFile, realpath } from 'node:fs/promises'
import { basename, extname, join, sep } from 'node:path'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { AppError } from '../../main/errors'
import type { ScopedLogger } from '../../main/logging/logger'
import { parseArtworkUrl } from '../../main/media-context/artwork-cache'
import type { ArrArtworkReader } from '../../main/media-context/artwork-protocol'
import { parseArrArtworkUrl } from '../../main/integrations/arr-artwork'
import type { ArtworkSize } from '../../main/media-context/tmdb-client'
import {
  LogJobId,
  streamLogsText,
  suggestedLogFilename,
  type LogAccess
} from '../../main/operations/logs.operations'
import { exportPresetsText, importPresetsText } from '../../main/operations/presets.operations'
import type { PresetService } from '../../main/presets/preset.service'
import type { IpcError, IpcResult, PresetImportResult } from '../../shared/ipc-contract'
import {
  ARTWORK_PATH,
  FS_LIST_PATH,
  LOGS_EXPORT_PATH,
  PRESETS_EXPORT_PATH,
  PRESETS_IMPORT_PATH,
  artworkUrlFromPath,
  type VolumeListing
} from '../../shared/web-api'
import type { VolumeRoots } from '../files/volume-roots'
import { statusFor } from './create-http-server'

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.map': 'application/json; charset=utf-8'
}

/**
 * The page's policy, as a header (the build's `<meta>` CSP still applies on top). Same origin
 * for everything: the API, the event stream and the artwork route live on this server.
 */
export const WEB_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "connect-src 'self'",
  "font-src 'self' data:",
  "object-src 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'",
  "form-action 'none'"
].join('; ')

export interface WebRoutesOptions {
  /** Static build of the renderer (`out/renderer`); `null` = API only. */
  webDir: string | null
  roots: VolumeRoots
  artwork: { get(size: ArtworkSize, file: string): Promise<{ path: string; contentType: string }> }
  arrArtwork?: ArrArtworkReader
  presets: Pick<PresetService, 'exportPresets' | 'importPresets'>
  logs: Pick<LogAccess, 'file' | 'keep'>
  log: ScopedLogger
}

const failure = (code: IpcError['code'], message: string): IpcResult<never> => ({
  ok: false,
  error: { code, message }
})

function sendAppError(reply: FastifyReply, err: unknown): IpcResult<never> {
  if (err instanceof AppError) {
    const res = failure(err.code, err.message)
    reply.status(statusFor(res))
    return res
  }
  throw err
}

function contentDisposition(filename: string): string {
  const ascii =
    filename
      .normalize('NFKD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\x20-\x7e]+/g, '_')
      .replace(/["\\]/g, '_') || 'download'
  const encoded = encodeURIComponent(filename).replace(
    /['()*!]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`
  )
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`
}

/** A file of the build, or `null` when the path leaves the folder or does not exist. */
async function buildFile(webDir: string, urlPath: string): Promise<string | null> {
  let rel: string
  try {
    rel = decodeURIComponent(urlPath)
  } catch {
    return null
  }
  if (rel.includes('\0') || rel.split('/').includes('..')) return null
  const real = await realpath(join(webDir, rel)).catch(() => null)
  return real && real.startsWith(webDir + sep) ? real : null
}

/**
 * What the browser UI needs besides `/api/invoke` and `/api/events`: the renderer build at
 * `/`, the volume browser (`GET /api/fs/list`) and the artwork route.
 */
export async function registerWebRoutes(app: FastifyInstance, o: WebRoutesOptions): Promise<void> {
  const api = app.withTypeProvider<ZodTypeProvider>()

  api.get(
    FS_LIST_PATH,
    {
      schema: {
        querystring: z.object({
          path: z.string().min(1).max(4096).optional(),
          show: z.enum(['media', 'subtitle', 'any', 'none']).default('none'),
          query: z.string().max(256).optional()
        })
      }
    },
    async (req, reply): Promise<IpcResult<VolumeListing>> => {
      try {
        return {
          ok: true,
          data: await o.roots.list(req.query.path ?? null, req.query.show, req.query.query)
        }
      } catch (err) {
        return sendAppError(reply, err)
      }
    }
  )

  api.post(
    PRESETS_EXPORT_PATH,
    {
      schema: {
        body: z.object({ ids: z.array(z.string().min(1).max(64)).min(1).max(500) })
      }
    },
    async (req, reply) => {
      try {
        const exported = await exportPresetsText(o.presets, req.body.ids)
        return reply
          .header('content-type', 'application/json; charset=utf-8')
          .header('content-disposition', contentDisposition(exported.filename))
          .header('x-content-type-options', 'nosniff')
          .header('x-preset-count', String(exported.count))
          .header('cache-control', 'no-store')
          .send(exported.text)
      } catch (err) {
        return sendAppError(reply, err)
      }
    }
  )

  api.post(
    PRESETS_IMPORT_PATH,
    {
      schema: {
        body: z.object({
          text: z.string(),
          onConflict: z.enum(['rename', 'skip']).optional(),
          fileName: z.string().min(1).max(255).optional()
        })
      }
    },
    async (req, reply): Promise<IpcResult<PresetImportResult>> => {
      try {
        const result = await importPresetsText(o.presets, req.body.text, req.body.onConflict)
        const name = req.body.fileName ? basename(req.body.fileName) : ''
        return { ok: true, data: { path: name || 'presets.json', ...result } }
      } catch (err) {
        return sendAppError(reply, err)
      }
    }
  )

  api.get(
    LOGS_EXPORT_PATH,
    { schema: { querystring: z.object({ jobId: LogJobId.optional() }) } },
    async (req, reply) => {
      const { jobId } = req.query
      const stream = Readable.from(streamLogsText(o.logs, jobId), { objectMode: false })
      return reply
        .header('content-type', 'text/plain; charset=utf-8')
        .header('content-disposition', contentDisposition(suggestedLogFilename(new Date(), jobId)))
        .header('x-content-type-options', 'nosniff')
        .header('cache-control', 'no-store')
        .send(stream)
    }
  )

  api.get(`${ARTWORK_PATH}*`, async (req, reply) => {
    const rawUrl = artworkUrlFromPath(req.url.split('?')[0])
    const ref = parseArtworkUrl(rawUrl)
    if (ref) {
      try {
        const { path, contentType } = await o.artwork.get(ref.size, ref.file)
        return reply
          .header('content-type', contentType)
          .header('cache-control', 'public, max-age=31536000, immutable')
          .send(await readFile(path))
      } catch (err) {
        o.log.warn(`artwork ${ref.size}/${ref.file} unavailable`, err)
        return reply.status(502).send()
      }
    }

    const arrRef = o.arrArtwork ? parseArrArtworkUrl(rawUrl) : null
    if (!arrRef || !o.arrArtwork) return reply.status(404).send()
    try {
      const hit = await o.arrArtwork.get(arrRef.service, arrRef.id, arrRef.kind)
      if (!hit) return reply.status(404).send()
      return reply
        .header('content-type', hit.contentType)
        .header('cache-control', 'private, max-age=86400')
        .send(await readFile(hit.path))
    } catch (err) {
      o.log.warn(`artwork ${arrRef.service}/${arrRef.id}/${arrRef.kind} unavailable`, err)
      return reply.status(502).send()
    }
  })

  const webDir = o.webDir ? await realpath(o.webDir).catch(() => null) : null
  if (o.webDir && !webDir) o.log.warn(`web UI not found at ${o.webDir}: serving the API only`)
  if (!webDir) return

  const send = async (path: string, reply: FastifyReply): Promise<unknown> => {
    const ext = extname(path)
    const isHtml = ext === '.html'
    reply
      .header('content-type', CONTENT_TYPES[ext] ?? 'application/octet-stream')
      .header('x-content-type-options', 'nosniff')
      // Hashed asset names never change content; the page itself is always revalidated.
      .header(
        'cache-control',
        path.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache'
      )
    if (isHtml)
      reply.header('content-security-policy', WEB_CSP).header('referrer-policy', 'no-referrer')
    return reply.send(await readFile(path))
  }

  app.get('/', { config: { auth: 'public' } }, (_req, reply) =>
    send(join(webDir, 'index.html'), reply)
  )
  app.get('/*', { config: { auth: 'public' } }, async (req, reply) => {
    const urlPath = req.url.split('?')[0]
    // Unknown API paths keep the JSON 404 of the API.
    if (urlPath.startsWith('/api/')) return reply.callNotFound()
    const file = await buildFile(webDir, urlPath)
    if (!file) return reply.callNotFound()
    return send(file, reply)
  })
}
