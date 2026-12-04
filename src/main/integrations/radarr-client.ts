import { z } from 'zod'
import type { ArrRootFolder, RadarrServerInfo, RadarrTestRequest } from '../../shared/ipc-contract'
import { AppError, type AppErrorCode } from '../errors'
import { logger, type ScopedLogger } from '../logging/logger'
import {
  ARR_CACHE_TTL_MS,
  ARR_TIMEOUT_MS,
  arrConfigSignature,
  ArrClientError,
  ArrMemoryCache,
  executeArrRequest,
  listArrRootFolders,
  mapArrAppErrorCode,
  normalizeArrLanguage,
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
}

const languageRefSchema = z.looseObject({
  name: z.string().nullish()
})

const mediaInfoStreamSchema = z.looseObject({
  language: z.string().nullish()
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

const moviesListSchema = z.array(
  z.looseObject({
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
    added: z.string().nullish()
  })
)

function joinRemotePath(folder: string, relative: string): string {
  const cleanFolder = folder.replace(/[\\/]+$/, '')
  const cleanRelative = relative.replace(/^[\\/]+/, '')
  const sep = cleanFolder.includes('\\') && !cleanFolder.includes('/') ? '\\' : '/'
  return `${cleanFolder}${sep}${cleanRelative}`
}

function cacheKeyMovies(): string {
  return 'movies'
}

/**
 * Shared API v3 HTTP client for Radarr (used by Electron Main and headless server).
 * Authenticates via `X-Api-Key` from `SecretVault`, applies service -> BakaSub path mapping,
 * and caches movie library responses in memory with TTL and config/rescan invalidation.
 */
export class RadarrClient {
  private readonly ctx: ArrBaseContext<RadarrError>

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
      createError: (code, message, errOpts) => new RadarrError(code, message, errOpts)
    }
  }

  /** Clears all cached Radarr library responses. */
  invalidate(): void {
    this.ctx.cache.clear()
  }

  /** `GET /api/v3/system/status` -> `{ appName, version }`. Rejects pre-v3 versions with `UNSUPPORTED_VERSION`. */
  testConnection(overrides?: RadarrTestRequest, signal?: AbortSignal): Promise<RadarrServerInfo> {
    return testArrConnection(this.ctx, overrides, signal)
  }

  /** `GET /api/v3/rootfolder` -> remote Radarr root folders (unmapped). */
  listRootFolders(overrides?: RadarrTestRequest, signal?: AbortSignal): Promise<ArrRootFolder[]> {
    return listArrRootFolders(this.ctx, overrides, signal)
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

    const result: RadarrMovie[] = parsed.data.flatMap((movie) => {
      const rawFolderPath = movie.path?.trim() ?? ''
      if (movie.id <= 0 || !rawFolderPath) return []

      const mf = movie.movieFile
      const rawFilePath =
        mf?.path?.trim() ||
        (mf?.relativePath?.trim() ? joinRemotePath(rawFolderPath, mf.relativePath.trim()) : '')

      const embeddedSubtitles = mf
        ? parseArrMediaLanguages(mf.mediaInfo?.subtitles, mf.mediaInfo?.subtitleStreams)
        : []
      const audioFromMedia = mf
        ? (parseArrMediaLanguages(mf.mediaInfo?.audioLanguages, mf.mediaInfo?.audioStreams)[0] ??
          null)
        : null
      const audioFromFile = mf ? normalizeArrLanguage(mf.languages?.[0]?.name) : null
      const audioFromOriginal = normalizeArrLanguage(movie.originalLanguage?.name)

      return [
        {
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
          added: movie.added?.trim() || null
        }
      ]
    })

    this.ctx.cache.set(cacheKeyMovies(), sig, result)
    return [...result]
  }

  /** `POST /api/v3/command` `{ name: "RescanMovie", movieId }` and invalidates the movies cache. */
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
    this.invalidate()
  }
}
