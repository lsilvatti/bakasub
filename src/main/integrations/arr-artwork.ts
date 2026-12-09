import { createHash } from 'node:crypto'
import type { ArtworkCache } from '../media-context/artwork-cache'
import { ARR_MAX_CONCURRENT, PrioritySemaphore } from './arr-library'

export type ArrArtworkServiceKind = 'sonarr' | 'radarr'
export type ArrArtworkKind = 'poster' | 'fanart'

export interface ArrArtworkRef {
  service: ArrArtworkServiceKind
  id: number
  kind: ArrArtworkKind
}

export interface ArrImageInput {
  coverType?: string | null
  url?: string | null
}

export type ArrKnownImageMap = Partial<Record<ArrArtworkKind, string>>

export interface ArrArtworkSource {
  getKnownArtwork(
    id: number,
    kind: ArrArtworkKind
  ): Promise<{ urlHash: string; candidates: string[] } | null>
  fetchArtwork(
    id: number,
    candidates: readonly string[],
    signal?: AbortSignal
  ): Promise<{ body: Uint8Array; contentType: string }>
}

const SAFE_IMAGE_FILE = /^[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp)$/i
const ARR_ARTWORK_PATH = /^\/([1-9]\d{0,9})\/(poster|fanart)$/

export class ArrArtworkNotFoundError extends Error {
  constructor(message = 'Arr artwork not found') {
    super(message)
    this.name = 'ArrArtworkNotFoundError'
  }
}

/** Builds an internal `bakasub-media://` URL for a known Sonarr/Radarr item and cover type. */
export function arrArtworkUrl(
  service: ArrArtworkServiceKind,
  id: number,
  kind: ArrArtworkKind
): string {
  return `bakasub-media://${service}/${id}/${kind}`
}

/**
 * Parses `bakasub-media://(sonarr|radarr)/<id>/(poster|fanart)`. Any other host, non-positive
 * ID, unsupported cover type, traversal, query string, or extra segment returns `null`.
 */
export function parseArrArtworkUrl(raw: string): ArrArtworkRef | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (
    url.protocol !== 'bakasub-media:' ||
    (url.hostname !== 'sonarr' && url.hostname !== 'radarr') ||
    url.search !== '' ||
    url.hash !== '' ||
    url.port !== '' ||
    url.username !== '' ||
    url.password !== ''
  ) {
    return null
  }
  const match = ARR_ARTWORK_PATH.exec(url.pathname)
  if (!match) return null
  const id = Number(match[1])
  if (!Number.isSafeInteger(id) || id <= 0) return null
  return {
    service: url.hostname,
    id,
    kind: match[2] as ArrArtworkKind
  }
}

function sanitizeImageFilename(rawUrl: string | null | undefined, kind: ArrArtworkKind): string {
  const pathOnly = (rawUrl ?? '').split(/[?#]/)[0]
  if (!pathOnly || pathOnly.split('/').includes('..')) return `${kind}.jpg`
  const segment = pathOnly.split('/').pop()?.trim() ?? ''
  if (SAFE_IMAGE_FILE.test(segment)) return segment
  return `${kind}.jpg`
}

/**
 * Extracts supported `poster` and `fanart` filenames from Sonarr/Radarr `images[]`, discarding
 * `remoteUrl` and any unsupported cover types so external CDN URLs never leave the parser.
 */
export function extractArrKnownImages(
  images: readonly ArrImageInput[] | null | undefined
): ArrKnownImageMap {
  const known: ArrKnownImageMap = {}
  if (!images || images.length === 0) return known

  for (const img of images) {
    const type = img.coverType?.trim().toLowerCase()
    if (type !== 'poster' && type !== 'fanart') continue
    if (known[type] !== undefined) continue
    known[type] = sanitizeImageFilename(img.url, type)
  }
  return known
}

/**
 * Builds ordered `/api/v3/mediacover/<id>/<file>` candidate filenames, preferring Sonarr/Radarr's
 * resized variants (`poster-250`, `fanart-360`) before falling back to the full-size filename.
 */
export function buildMediacoverCandidates(kind: ArrArtworkKind, baseFile: string): string[] {
  const safeBase = SAFE_IMAGE_FILE.test(baseFile) ? baseFile : `${kind}.jpg`
  const extMatch = /\.([A-Za-z0-9]+)$/.exec(safeBase)
  const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg'
  const reducedPrefix = kind === 'poster' ? 'poster-250' : 'fanart-360'

  const raw = safeBase.toLowerCase().startsWith(`${reducedPrefix}.`)
    ? [safeBase, `${kind}.${ext}`]
    : [`${reducedPrefix}.${ext}`, ...(ext !== 'jpg' ? [`${reducedPrefix}.jpg`] : []), safeBase]

  const seen = new Set<string>()
  const out: string[] = []
  for (const candidate of raw) {
    const lower = candidate.toLowerCase()
    if (!SAFE_IMAGE_FILE.test(candidate) || seen.has(lower)) continue
    seen.add(lower)
    out.push(candidate)
  }
  return out
}

/** Stable 16-hex-char hash of the normalized service URL so disk cache keys follow URL changes. */
export function arrUrlCacheHash(url: string): string {
  const normalized = url.trim().replace(/\/+$/, '')
  return createHash('sha256').update(normalized).digest('hex').slice(0, 16)
}

/**
 * Serves Sonarr/Radarr poster and fanart images via the shared `ArtworkCache` without exposing
 * API keys or third-party CDN URLs. Rejects unknown IDs and disabled services with `null` (404)
 * before any network request is made.
 */
export class ArrArtworkService {
  private readonly limiters: Record<ArrArtworkServiceKind, PrioritySemaphore>

  constructor(
    private readonly o: {
      cache: Pick<ArtworkCache, 'getOrFetch'>
      sonarr: ArrArtworkSource
      radarr: ArrArtworkSource
      maxConcurrent?: number
    }
  ) {
    const max = o.maxConcurrent ?? ARR_MAX_CONCURRENT
    this.limiters = { sonarr: new PrioritySemaphore(max), radarr: new PrioritySemaphore(max) }
  }

  async get(
    service: ArrArtworkServiceKind,
    id: number,
    kind: ArrArtworkKind,
    signal?: AbortSignal
  ): Promise<{ path: string; contentType: string } | null> {
    if (!Number.isSafeInteger(id) || id <= 0) return null
    const source = service === 'sonarr' ? this.o.sonarr : this.o.radarr
    const known = await source.getKnownArtwork(id, kind)
    if (!known) return null

    const cacheKey = `${service}_${known.urlHash}_${id}_${kind}`
    try {
      return await this.o.cache.getOrFetch(cacheKey, () =>
        this.limiters[service].run(
          'normal',
          () => source.fetchArtwork(id, known.candidates, signal),
          signal
        )
      )
    } catch (err) {
      if (err instanceof ArrArtworkNotFoundError) return null
      throw err
    }
  }
}
