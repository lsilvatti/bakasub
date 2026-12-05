import { readFile } from 'node:fs/promises'
import {
  parseArrArtworkUrl,
  type ArrArtworkKind,
  type ArrArtworkServiceKind
} from '../integrations/arr-artwork'
import { parseArtworkUrl } from './artwork-cache'
import type { ArtworkSize } from './tmdb-client'

export interface ArrArtworkReader {
  get(
    service: ArrArtworkServiceKind,
    id: number,
    kind: ArrArtworkKind,
    signal?: AbortSignal
  ): Promise<{ path: string; contentType: string } | null>
}

/** Request handler for `protocol.handle('bakasub-media', …)`. No Electron import: tested in Node. */
export function artworkProtocolHandler(
  cache: {
    get(size: ArtworkSize, file: string): Promise<{ path: string; contentType: string }>
  },
  arrArtwork?: ArrArtworkReader
): (req: Request) => Promise<Response> {
  return async (req) => {
    const ref = parseArtworkUrl(req.url)
    if (ref) {
      try {
        const { path, contentType } = await cache.get(ref.size, ref.file)
        return new Response(new Uint8Array(await readFile(path)), {
          headers: {
            'content-type': contentType,
            // TMDB image files are content-addressed: a name never changes content.
            'cache-control': 'public, max-age=31536000, immutable'
          }
        })
      } catch {
        return new Response(null, { status: 502 })
      }
    }

    const arrRef = arrArtwork ? parseArrArtworkUrl(req.url) : null
    if (!arrRef || !arrArtwork) return new Response(null, { status: 404 })
    try {
      const hit = await arrArtwork.get(arrRef.service, arrRef.id, arrRef.kind, req.signal)
      if (!hit) return new Response(null, { status: 404 })
      return new Response(new Uint8Array(await readFile(hit.path)), {
        headers: {
          'content-type': hit.contentType,
          'cache-control': 'private, max-age=86400'
        }
      })
    } catch {
      return new Response(null, { status: 502 })
    }
  }
}
