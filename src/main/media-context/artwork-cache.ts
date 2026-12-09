import { access, mkdir, readdir, rename, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { AppError } from '../errors'
import { ARTWORK_SIZES, type ArtworkSize } from './tmdb-client'

const CDN = 'https://image.tmdb.org/t/p'
export const MAX_ARTWORK_BYTES = 10 * 1024 * 1024
const FILE = /^[A-Za-z0-9_-]+\.(?:jpg|jpeg|png|webp)$/
async function exists(path: string): Promise<boolean> {
  return access(path).then(
    () => true,
    () => false
  )
}

const CACHE_KEY = /^[A-Za-z0-9_-]+$/
const IMAGE_EXTS = ['jpg', 'png', 'webp'] as const
type ImageExt = (typeof IMAGE_EXTS)[number]

const CONTENT_TYPES: Readonly<Record<string, string>> = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp'
}

const EXT_BY_MIME: Readonly<Record<string, ImageExt>> = {
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp'
}

const MIME_BY_EXT: Readonly<Record<ImageExt, string>> = {
  jpg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp'
}

/**
 * `bakasub-media://tmdb/<size>/<file>` -> what to serve. Anything else (other host, size, path
 * segments, encoded slashes, other extensions) is rejected: the URL comes from the renderer.
 */
export function parseArtworkUrl(raw: string): { size: ArtworkSize; file: string } | null {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    return null
  }
  if (url.protocol !== 'bakasub-media:' || url.hostname !== 'tmdb') return null
  const m = /^\/([a-z0-9]+)\/([^/]+)$/.exec(url.pathname)
  if (!m) return null
  const size = m[1] as ArtworkSize
  if (!ARTWORK_SIZES.includes(size) || !FILE.test(m[2])) return null
  return { size, file: m[2] }
}

/**
 * Disk cache for artwork in `userData/cache/artwork`, filled on demand by the `bakasub-media:`
 * protocol and `/artwork/` HTTP route. The renderer never touches the network. LRU by mtime
 * (touched on every hit), capped at `maxBytes`.
 */
export class ArtworkCache {
  private readonly inflight = new Map<string, Promise<{ path: string; contentType: string }>>()
  private readonly fetch: typeof fetch
  /** Files written but not yet protected by a finished eviction pass. */
  private readonly protectedNames = new Set<string>()
  private evictRunning: Promise<void> | null = null
  private evictQueued = false
  private skippedProtected = false

  constructor(private readonly o: { dir: string; maxBytes: number; fetch?: typeof fetch }) {
    this.fetch = o.fetch ?? globalThis.fetch
  }

  get(size: ArtworkSize, file: string): Promise<{ path: string; contentType: string }> {
    if (!ARTWORK_SIZES.includes(size) || !FILE.test(file))
      return Promise.reject(new AppError('INVALID_INPUT', 'Invalid artwork reference'))
    const name = `${size}_${file}`
    const path = join(this.o.dir, name)
    const contentType = CONTENT_TYPES[file.split('.').pop()!.toLowerCase()]
    const inflightKey = `tmdb:${name}`
    const pending = this.inflight.get(inflightKey)
    if (pending) return pending
    const task = (async () => {
      if (await exists(path)) {
        await this.touchHit(path)
        return { path, contentType }
      }
      const body = await this.download(`${CDN}/${size}/${file}`)
      await this.writeAndEvict(name, body)
      return { path, contentType }
    })().finally(() => this.inflight.delete(inflightKey))
    this.inflight.set(inflightKey, task)
    return task
  }

  /**
   * Resolves a keyed artwork entry (`[A-Za-z0-9_-]+`) stored under `<dir>/<key>.<ext>`,
   * sharing the same disk folder, LRU budget, and in-flight deduplication as TMDB artwork.
   */
  getOrFetch(
    key: string,
    fetchBytes: () => Promise<{ body: Uint8Array; contentType: string }>
  ): Promise<{ path: string; contentType: string }> {
    if (!CACHE_KEY.test(key)) {
      return Promise.reject(new AppError('INVALID_INPUT', 'Invalid artwork cache key'))
    }
    const inflightKey = `key:${key}`
    const pending = this.inflight.get(inflightKey)
    if (pending) return pending

    const task = (async () => {
      for (const ext of IMAGE_EXTS) {
        const candidate = join(this.o.dir, `${key}.${ext}`)
        if (await exists(candidate)) {
          await this.touchHit(candidate)
          return { path: candidate, contentType: MIME_BY_EXT[ext] }
        }
      }
      const { body, contentType } = await fetchBytes()
      const mime = contentType.split(';')[0].trim().toLowerCase()
      const ext = EXT_BY_MIME[mime]
      if (!ext) {
        throw new AppError('NETWORK', `Unsupported artwork content-type: ${mime || 'unknown'}`)
      }
      if (body.byteLength === 0 || body.byteLength > MAX_ARTWORK_BYTES) {
        throw new AppError('NETWORK', 'Artwork payload size out of bounds')
      }
      const fileName = `${key}.${ext}`
      const path = await this.writeAndEvict(fileName, body)
      return { path, contentType: MIME_BY_EXT[ext] }
    })().finally(() => this.inflight.delete(inflightKey))

    this.inflight.set(inflightKey, task)
    return task
  }

  private async touchHit(path: string): Promise<void> {
    const now = new Date()
    await utimes(path, now, now).catch(() => undefined)
  }

  private async download(url: string): Promise<Uint8Array> {
    const res = await this.fetch(url, { signal: AbortSignal.timeout(15_000) }).catch((err) => {
      throw new AppError('NETWORK', 'TMDB image CDN unreachable', { cause: err })
    })
    const type = res.headers.get('content-type') ?? ''
    if (!res.ok || !type.startsWith('image/'))
      throw new AppError('NETWORK', `Artwork download failed (${res.status} ${type})`)
    const body = new Uint8Array(await res.arrayBuffer())
    if (body.byteLength > MAX_ARTWORK_BYTES) throw new AppError('NETWORK', 'Artwork too large')
    return body
  }

  private async writeAndEvict(fileName: string, body: Uint8Array): Promise<string> {
    const path = join(this.o.dir, fileName)
    await mkdir(this.o.dir, { recursive: true })
    const partial = `${path}.partial`
    try {
      await writeFile(partial, body)
      await rename(partial, path)
    } catch (err) {
      await rm(partial, { force: true }).catch(() => undefined)
      throw err
    }
    this.protectedNames.add(fileName)
    try {
      await this.scheduleEvict()
    } finally {
      this.protectedNames.delete(fileName)
      // A pass may have skipped over-budget files only because they were protected: retry once
      // the last protection is released.
      if (this.skippedProtected && this.protectedNames.size === 0) {
        this.skippedProtected = false
        void this.scheduleEvict()
      }
    }
    return path
  }

  /**
   * Coalesces eviction: at most one pass runs at a time and any number of requests arriving during
   * it collapse into a single follow-up pass. Callers resolve once a pass that started after their
   * write has finished.
   */
  private scheduleEvict(): Promise<void> {
    if (!this.evictRunning) {
      this.evictRunning = this.runEvictLoop().finally(() => {
        this.evictRunning = null
      })
      return this.evictRunning
    }
    this.evictQueued = true
    return this.evictRunning
  }

  private async runEvictLoop(): Promise<void> {
    do {
      this.evictQueued = false
      await this.evict().catch(() => undefined)
    } while (this.evictQueued)
  }

  /** Deletes least recently used files until the cache fits. Never deletes in-progress writes. */
  private async evict(): Promise<void> {
    const names = await readdir(this.o.dir).catch(() => [] as string[])
    const stats = await Promise.all(
      names
        .filter((n) => !n.endsWith('.partial'))
        .map(async (n) => {
          const s = await stat(join(this.o.dir, n)).catch(() => null)
          if (!s || !s.isFile()) return null
          return { n, size: s.size, used: s.mtimeMs }
        })
    )
    const files = stats.filter((f): f is { n: string; size: number; used: number } => f !== null)
    let total = files.reduce((sum, f) => sum + f.size, 0)
    for (const f of files.sort((a, b) => a.used - b.used)) {
      if (total <= this.o.maxBytes) break
      if (this.protectedNames.has(f.n)) {
        this.skippedProtected = true
        continue
      }
      await rm(join(this.o.dir, f.n), { force: true })
      total -= f.size
    }
  }
}
