import { readFile, realpath } from 'node:fs/promises'
import { extname, join, sep } from 'node:path'
import type { FastifyInstance, FastifyReply } from 'fastify'
import type { ZodTypeProvider } from 'fastify-type-provider-zod'
import { z } from 'zod'
import { AppError } from '../../main/errors'
import type { ScopedLogger } from '../../main/logging/logger'
import { parseArtworkUrl } from '../../main/media-context/artwork-cache'
import type { ArtworkSize } from '../../main/media-context/tmdb-client'
import type { IpcError, IpcResult } from '../../shared/ipc-contract'
import {
  ARTWORK_PATH,
  FS_LIST_PATH,
  artworkUrlFromPath,
  type VolumeListing
} from '../../shared/web-api'
import type { VolumeRoots } from '../files/volume-roots'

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
  log: ScopedLogger
}

const failure = (code: IpcError['code'], message: string): IpcResult<never> => ({
  ok: false,
  error: { code, message }
})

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
          show: z.enum(['media', 'subtitle', 'any', 'none']).default('none')
        })
      }
    },
    async (req, reply): Promise<IpcResult<VolumeListing>> => {
      try {
        return { ok: true, data: await o.roots.list(req.query.path ?? null, req.query.show) }
      } catch (err) {
        if (err instanceof AppError) {
          reply.status(422)
          return failure(err.code, err.message)
        }
        throw err
      }
    }
  )

  api.get(`${ARTWORK_PATH}*`, async (req, reply) => {
    const ref = parseArtworkUrl(artworkUrlFromPath(req.url.split('?')[0]))
    if (!ref) return reply.status(404).send()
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
