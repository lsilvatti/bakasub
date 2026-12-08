import { z } from 'zod'
import type {
  ArrRootFolder,
  IntegrationConfig,
  ArrTag,
  RadarrServerInfo,
  RadarrTestRequest
} from '../../shared/ipc-contract'
import { AppError, type AppErrorCode } from '../errors'
import { logger, type ScopedLogger } from '../logging/logger'
import {
  arrArtworkUrl,
  extractArrKnownImages,
  type ArrArtworkKind,
  type ArrArtworkSource,
  type ArrKnownImageMap
} from './arr-artwork'
import {
  ARR_CACHE_TTL_MS,
  ARR_TIMEOUT_MS,
  arrConfigSignature,
  ArrClientError,
  arrImageListSchema,
  ArrKnownArtworkIndex,
  ArrMemoryCache,
  attachEmbeddedSubtitleDetails,
  executeArrRequest,
  fetchArrMediacover,
  getArrKnownArtwork,
  listArrRootFolders,
  listArrTags,
  mapArrAppErrorCode,
  normalizeArrLanguage,
  parseArrEmbeddedSubtitleDetails,
  parseArrMediaLanguages,
  requireEnabledArrConfig,
  testArrConnection,
  type ArrBaseContext,
  type ArrClientOptions,
  type ArrErrorCode
} from './arr-client'
import { mapPath } from './path-mapping'

export const RADARR_TIMEOUT_MS = ARR_TIMEOUT_MS
export const RADARR_CACHE_TTL_MS = ARR_CACHE_TTL_MS

export type RadarrErrorCode = ArrErrorCode

export class RadarrError extends ArrClientError {
  constructor(code: RadarrErrorCode, message: string, options?: { status?: number }) {
    super(code, message, options)
    this.name = 'RadarrError'
  }
}

/** Maps a `RadarrError` code onto the stable `AppErrorCode` used across IPC and UI error translations. */
export function radarrAppErrorCode(err: RadarrError): AppErrorCode {
  return mapArrAppErrorCode('RADARR', err)
}

export type RadarrClientOptions = ArrClientOptions

export interface RadarrMovie {
  id: number
  title: string
  year: number
  tmdbId: number | null
  imdbId: string | null
  hasFile: boolean
  path: string
  filePath: string | null
  embeddedSubtitles: string[]
  audioLanguage: string | null
  overview: string | null
  added: string | null
  tags: number[]
  posterUrl: string | null
  backdropUrl: string | null
}

const languageRefSchema = z.looseObject({
  name: z.string().nullish()
})

const mediaInfoStreamSchema = z.looseObject({
  language: z.string().nullish(),
  forced: z.boolean().nullish(),
  hearingImpaired: z.boolean().nullish()
})

const movieFileSchema = z.looseObject({
  id: z.number().int().optional(),
  relativePath: z.string().nullish(),
  path: z.string().nullish(),
  languages: z.array(languageRefSchema).nullish(),
  mediaInfo: z
    .looseObject({
      subtitles: z.string().nullish(),
      audioLanguages: z.string().nullish(),
      subtitleStreams: z.array(mediaInfoStreamSchema).nullish(),
      audioStreams: z.array(mediaInfoStreamSchema).nullish()
    })
    .nullish()
})

const movieSchema = z.looseObject({
  id: z.number().int(),
  title: z.string(),
  year: z.number().int().optional(),
  tmdbId: z.number().int().nullish(),
  imdbId: z.string().nullish(),
  hasFile: z.boolean().nullish(),
  path: z.string().nullish(),
  originalLanguage: languageRefSchema.nullish(),
  movieFile: movieFileSchema.nullish(),
  overview: z.string().nullish(),
  added: z.string().nullish(),
  tags: z.array(z.number().int()).nullish(),
  images: arrImageListSchema
})

const moviesListSchema = z.array(movieSchema)

type RawRadarrMovie = z.infer<typeof movieSchema>

function joinRemotePath(folder: string, relative: string): string {
  const cleanFolder = folder.replace(/[\\/]+$/, '')
  const cleanRelative = relative.replace(/^[\\/]+/, '')
  const sep = cleanFolder.includes('\\') && !cleanFolder.includes('/') ? '\\' : '/'
  return `${cleanFolder}${sep}${cleanRelative}`
}

/**
 * Normalizes one raw `/api/v3/movie` entry: maps folder/file paths through `pathMappings` and
 * extracts known poster/fanart files. Returns `null` for entries without a usable folder path.
 */
function toRadarrMovie(
  movie: RawRadarrMovie,
  config: IntegrationConfig
): { movie: RadarrMovie; knownImages: ArrKnownImageMap } | null {
  const rawFolderPath = movie.path?.trim() ?? ''
  if (movie.id <= 0 || !rawFolderPath) return null
  const knownImages = extractArrKnownImages(movie.images)

  const mf = movie.movieFile
  const rawFilePath =
    mf?.path?.trim() ||
    (mf?.relativePath?.trim() ? joinRemotePath(rawFolderPath, mf.relativePath.trim()) : '')

  const embeddedSubtitles = mf
    ? parseArrMediaLanguages(mf.mediaInfo?.subtitles, mf.mediaInfo?.subtitleStreams)
    : []
  const audioFromMedia = mf
    ? (parseArrMediaLanguages(mf.mediaInfo?.audioLanguages, mf.mediaInfo?.audioStreams)[0] ?? null)
    : null
  const audioFromFile = mf ? normalizeArrLanguage(mf.languages?.[0]?.name) : null
  const audioFromOriginal = normalizeArrLanguage(movie.originalLanguage?.name)

  const dto: RadarrMovie = {
    id: movie.id,
    title: movie.title,
    year: movie.year ?? 0,
    tmdbId: movie.tmdbId && movie.tmdbId > 0 ? movie.tmdbId : null,
    imdbId: movie.imdbId?.trim() || null,
    hasFile: movie.hasFile ?? Boolean(rawFilePath),
    path: mapPath(rawFolderPath, config.pathMappings),
    filePath: rawFilePath ? mapPath(rawFilePath, config.pathMappings) : null,
    embeddedSubtitles,
    audioLanguage: audioFromMedia ?? audioFromFile ?? audioFromOriginal,
    overview: movie.overview?.trim() || null,
    added: movie.added?.trim() || null,
    tags: movie.tags?.filter((tagId) => Number.isInteger(tagId) && tagId > 0) ?? [],
    posterUrl: knownImages.poster ? arrArtworkUrl('radarr', movie.id, 'poster') : null,
    backdropUrl: knownImages.fanart ? arrArtworkUrl('radarr', movie.id, 'fanart') : null
  }
  return {
    movie: attachEmbeddedSubtitleDetails(
      dto,
      mf
        ? parseArrEmbeddedSubtitleDetails(mf.mediaInfo?.subtitles, mf.mediaInfo?.subtitleStreams)
        : []
    ),
    knownImages
  }
}

function cacheKeyMovies(): string {
  return 'movies'
}

/**
 * Shared API v3 HTTP client for Radarr (used by Electron Main and headless server).
 * Authenticates via `X-Api-Key` from `SecretVault`, applies service -> BakaSub path mapping,
 * and caches movie library responses in memory with TTL and config/rescan invalidation.
 */
export class RadarrClient implements ArrArtworkSource {
  private readonly ctx: ArrBaseContext<RadarrError>
  private readonly invalidateListeners = new Set<(movieId?: number) => void>()

  constructor(options: RadarrClientOptions) {
    const fetchImpl = options.fetch ?? globalThis.fetch
    const logImpl: Pick<ScopedLogger, 'error'> = options.log ?? logger.http
    const timeoutMs = options.timeoutMs ?? RADARR_TIMEOUT_MS
    const cache = new ArrMemoryCache(
      options.cacheTtlMs ?? RADARR_CACHE_TTL_MS,
      options.now ?? Date.now
    )

    this.ctx = {
      serviceName: 'Radarr',
      options,
      fetch: fetchImpl,
      log: logImpl,
      timeoutMs,
      cache,
      knownArtwork: new ArrKnownArtworkIndex(),
      createError: (code, message, errOpts) => new RadarrError(code, message, errOpts)
    }
  }

  /** Registers a listener invoked when all cache (`undefined`) or one movie (`movieId`) invalidates. */
  onInvalidate(listener: (movieId?: number) => void): () => void {
    this.invalidateListeners.add(listener)
    return () => this.invalidateListeners.delete(listener)
  }

  /** Clears all cached Radarr library responses. */
  invalidate(): void {
    this.ctx.cache.clear()
    this.ctx.knownArtwork?.clear()
    for (const listener of this.invalidateListeners) listener(undefined)
  }

  getKnownArtwork(
    movieId: number,
    kind: ArrArtworkKind
  ): Promise<{ urlHash: string; candidates: string[] } | null> {
    return getArrKnownArtwork(this.ctx, movieId, kind)
  }

  fetchArtwork(
    movieId: number,
    candidates: readonly string[],
    signal?: AbortSignal
  ): Promise<{ body: Uint8Array; contentType: string }> {
    return fetchArrMediacover(this.ctx, movieId, candidates, signal)
  }

  /** `GET /api/v3/system/status` -> `{ appName, version }`. Rejects pre-v3 versions with `UNSUPPORTED_VERSION`. */
  testConnection(overrides?: RadarrTestRequest, signal?: AbortSignal): Promise<RadarrServerInfo> {
    return testArrConnection(this.ctx, overrides, signal)
  }

  /** `GET /api/v3/rootfolder` -> remote Radarr root folders (unmapped). */
  listRootFolders(overrides?: RadarrTestRequest, signal?: AbortSignal): Promise<ArrRootFolder[]> {
    return listArrRootFolders(this.ctx, overrides, signal)
  }

  /** `GET /api/v3/tag` -> configured Radarr tags sorted by label. */
  listTags(overrides?: RadarrTestRequest, signal?: AbortSignal): Promise<ArrTag[]> {
    return listArrTags(this.ctx, overrides, signal)
  }

  /** `GET /api/v3/movie` -> normalized movies with mapped folder/file paths and `movieFile.mediaInfo` (cached). */
  async listMovies(signal?: AbortSignal): Promise<RadarrMovie[]> {
    const config = await requireEnabledArrConfig(this.ctx)
    const sig = arrConfigSignature(config)
    const cached = this.ctx.cache.get<RadarrMovie[]>(cacheKeyMovies(), sig)
    if (cached !== undefined) return cached

    const body = await executeArrRequest(this.ctx, 'GET', '/api/v3/movie', {
      config,
      expectJson: true,
      signal
    })
    const parsed = moviesListSchema.safeParse(body)
    if (!parsed.success) {
      const msg = 'Radarr returned an unexpected /api/v3/movie response'
      this.ctx.log.error(msg)
      throw new RadarrError('UNREACHABLE', msg)
    }

    const knownById = new Map<number, ArrKnownImageMap>()
    const result: RadarrMovie[] = parsed.data.flatMap((raw) => {
      const mapped = toRadarrMovie(raw, config)
      if (!mapped) return []
      if (mapped.knownImages.poster || mapped.knownImages.fanart) {
        knownById.set(mapped.movie.id, mapped.knownImages)
      }
      return [mapped.movie]
    })

    this.ctx.knownArtwork?.replace(sig, knownById)
    this.ctx.cache.set(cacheKeyMovies(), sig, result)
    return [...result]
  }

  /**
   * `GET /api/v3/movie/{id}` -> one normalized movie, bypassing the library cache. Patches the
   * cached movie list (keeping its TTL) and the artwork index for that ID only, so other movies
   * keep their cached data and artwork. Returns `null` when Radarr no longer knows the movie.
   */
  async getMovie(movieId: number, signal?: AbortSignal): Promise<RadarrMovie | null> {
    if (!Number.isSafeInteger(movieId) || movieId <= 0) {
      throw new AppError('INVALID_INPUT', 'Invalid Radarr movie ID')
    }
    const config = await requireEnabledArrConfig(this.ctx)
    const sig = arrConfigSignature(config)

    let body: unknown
    try {
      body = await executeArrRequest(this.ctx, 'GET', `/api/v3/movie/${movieId}`, {
        config,
        expectJson: true,
        signal
      })
    } catch (err) {
      if (err instanceof RadarrError && err.code === 'HTTP_404') {
        this.forgetMovie(sig, movieId)
        return null
      }
      throw err
    }

    const parsed = movieSchema.safeParse(body)
    if (!parsed.success || parsed.data.id !== movieId) {
      const msg = `Radarr returned an unexpected /api/v3/movie/${movieId} response`
      this.ctx.log.error(msg)
      throw new RadarrError('UNREACHABLE', msg)
    }

    const mapped = toRadarrMovie(parsed.data, config)
    if (!mapped) {
      this.forgetMovie(sig, movieId)
      return null
    }
    const hasArtwork = Boolean(mapped.knownImages.poster || mapped.knownImages.fanart)
    this.ctx.knownArtwork?.upsert(sig, movieId, hasArtwork ? mapped.knownImages : null)
    this.ctx.cache.patch<RadarrMovie[]>(cacheKeyMovies(), sig, (movies) => {
      const idx = movies.findIndex((m) => m.id === movieId)
      return idx === -1
        ? [...movies, mapped.movie]
        : movies.map((m) => (m.id === movieId ? mapped.movie : m))
    })
    return mapped.movie
  }

  private forgetMovie(sig: string, movieId: number): void {
    this.ctx.knownArtwork?.upsert(sig, movieId, null)
    this.ctx.cache.patch<RadarrMovie[]>(cacheKeyMovies(), sig, (movies) =>
      movies.filter((m) => m.id !== movieId)
    )
  }

  /**
   * `POST /api/v3/command` `{ name: "RescanMovie", movieId }` and invalidates the movies cache.
   * The artwork index is kept: a rescan reads files from disk and never changes the movie's
   * poster/fanart, and clearing it would 404 every `/artwork/radarr/...` request until the next
   * full list fetch.
   */
  async rescanMovie(movieId: number, signal?: AbortSignal): Promise<void> {
    if (!Number.isInteger(movieId) || movieId <= 0) {
      throw new AppError('INVALID_INPUT', 'Invalid Radarr movie ID')
    }
    const config = await requireEnabledArrConfig(this.ctx)
    await executeArrRequest(this.ctx, 'POST', '/api/v3/command', {
      config,
      body: { name: 'RescanMovie', movieId },
      expectJson: false,
      signal
    })
    this.ctx.cache.clear()
    for (const listener of this.invalidateListeners) listener(movieId)
  }
}
