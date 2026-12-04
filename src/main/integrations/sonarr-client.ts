import { z } from 'zod'
import type {
  ArrRootFolder,
  ArrTag,
  SonarrServerInfo,
  SonarrTestRequest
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

export const SONARR_TIMEOUT_MS = ARR_TIMEOUT_MS
export const SONARR_CACHE_TTL_MS = ARR_CACHE_TTL_MS

export type SonarrErrorCode = ArrErrorCode

export class SonarrError extends ArrClientError {
  constructor(code: SonarrErrorCode, message: string, options?: { status?: number }) {
    super(code, message, options)
    this.name = 'SonarrError'
  }
}

/** Maps a `SonarrError` code onto the stable `AppErrorCode` used across IPC and UI error translations. */
export function sonarrAppErrorCode(err: SonarrError): AppErrorCode {
  return mapArrAppErrorCode('SONARR', err)
}

export type SonarrClientOptions = ArrClientOptions

export interface SonarrSeries {
  id: number
  title: string
  year: number
  tmdbId: number | null
  tvdbId: number | null
  imdbId: string | null
  path: string
  audioLanguage: string | null
  status: string | null
  overview: string | null
  added: string | null
  tags: number[]
  posterUrl: string | null
  backdropUrl: string | null
}

export interface SonarrEpisode {
  id: number
  seriesId: number
  episodeFileId: number | null
  seasonNumber: number
  episodeNumber: number
  title: string
  hasFile: boolean
  airDate: string | null
  overview: string | null
}

export interface SonarrEpisodeFile {
  id: number
  seriesId: number
  seasonNumber: number
  path: string
  embeddedSubtitles: string[]
  audioLanguage: string | null
}

const languageRefSchema = z.looseObject({
  name: z.string().nullish()
})

const seriesListSchema = z.array(
  z.looseObject({
    id: z.number().int(),
    title: z.string(),
    year: z.number().int().optional(),
    tmdbId: z.number().int().nullish(),
    tvdbId: z.number().int().nullish(),
    imdbId: z.string().nullish(),
    path: z.string().nullish(),
    originalLanguage: languageRefSchema.nullish(),
    status: z.string().nullish(),
    overview: z.string().nullish(),
    added: z.string().nullish(),
    tags: z.array(z.number().int()).nullish(),
    images: arrImageListSchema
  })
)

const episodesListSchema = z.array(
  z.looseObject({
    id: z.number().int(),
    seriesId: z.number().int(),
    episodeFileId: z.number().int().nullish(),
    seasonNumber: z.number().int(),
    episodeNumber: z.number().int(),
    title: z.string().nullish(),
    hasFile: z.boolean().optional(),
    airDate: z.string().nullish(),
    overview: z.string().nullish()
  })
)

const subtitleStreamSchema = z.looseObject({
  language: z.string().nullish(),
  forced: z.boolean().nullish(),
  hearingImpaired: z.boolean().nullish()
})

const episodeFilesListSchema = z.array(
  z.looseObject({
    id: z.number().int(),
    seriesId: z.number().int(),
    seasonNumber: z.number().int().optional(),
    path: z.string().nullish(),
    languages: z.array(languageRefSchema).nullish(),
    mediaInfo: z
      .looseObject({
        subtitles: z.string().nullish(),
        audioLanguages: z.string().nullish(),
        subtitleStreams: z.array(subtitleStreamSchema).nullish()
      })
      .nullish()
  })
)

function cacheKeySeries(): string {
  return 'series'
}

function cacheKeyEpisodes(seriesId: number): string {
  return `episodes:${seriesId}`
}

function cacheKeyEpisodeFiles(seriesId: number): string {
  return `episodeFiles:${seriesId}`
}

/**
 * Shared API v3 HTTP client for Sonarr (used by Electron Main and headless server).
 * Authenticates via `X-Api-Key` from `SecretVault`, applies service -> BakaSub path mapping,
 * and caches library responses in memory with TTL and config/rescan invalidation.
 */
export class SonarrClient implements ArrArtworkSource {
  private readonly ctx: ArrBaseContext<SonarrError>
  private readonly invalidateListeners = new Set<(seriesId?: number) => void>()

  constructor(options: SonarrClientOptions) {
    const fetchImpl = options.fetch ?? globalThis.fetch
    const logImpl: Pick<ScopedLogger, 'error'> = options.log ?? logger.http
    const timeoutMs = options.timeoutMs ?? SONARR_TIMEOUT_MS
    const cache = new ArrMemoryCache(
      options.cacheTtlMs ?? SONARR_CACHE_TTL_MS,
      options.now ?? Date.now
    )

    this.ctx = {
      serviceName: 'Sonarr',
      options,
      fetch: fetchImpl,
      log: logImpl,
      timeoutMs,
      cache,
      knownArtwork: new ArrKnownArtworkIndex(),
      createError: (code, message, errOpts) => new SonarrError(code, message, errOpts)
    }
  }

  /** Registers a listener invoked when all cache (`undefined`) or one series (`seriesId`) invalidates. */
  onInvalidate(listener: (seriesId?: number) => void): () => void {
    this.invalidateListeners.add(listener)
    return () => this.invalidateListeners.delete(listener)
  }

  /** Clears all cached Sonarr library responses. */
  invalidate(): void {
    this.ctx.cache.clear()
    this.ctx.knownArtwork?.clear()
    for (const listener of this.invalidateListeners) listener(undefined)
  }

  getKnownArtwork(
    seriesId: number,
    kind: ArrArtworkKind
  ): Promise<{ urlHash: string; candidates: string[] } | null> {
    return getArrKnownArtwork(this.ctx, seriesId, kind)
  }

  fetchArtwork(
    seriesId: number,
    candidates: readonly string[],
    signal?: AbortSignal
  ): Promise<{ body: Uint8Array; contentType: string }> {
    return fetchArrMediacover(this.ctx, seriesId, candidates, signal)
  }

  /** Clears cached episodes and episode files for a single series. */
  invalidateSeries(seriesId: number): void {
    this.ctx.cache.delete(cacheKeyEpisodes(seriesId))
    this.ctx.cache.delete(cacheKeyEpisodeFiles(seriesId))
    for (const listener of this.invalidateListeners) listener(seriesId)
  }

  /** `GET /api/v3/system/status` -> `{ appName, version }`. Rejects pre-v3 versions with `UNSUPPORTED_VERSION`. */
  testConnection(overrides?: SonarrTestRequest, signal?: AbortSignal): Promise<SonarrServerInfo> {
    return testArrConnection(this.ctx, overrides, signal)
  }

  /** `GET /api/v3/rootfolder` -> remote Sonarr root folders (unmapped). */
  listRootFolders(overrides?: SonarrTestRequest, signal?: AbortSignal): Promise<ArrRootFolder[]> {
    return listArrRootFolders(this.ctx, overrides, signal)
  }

  /** `GET /api/v3/tag` -> configured Sonarr tags sorted by label. */
  listTags(overrides?: SonarrTestRequest, signal?: AbortSignal): Promise<ArrTag[]> {
    return listArrTags(this.ctx, overrides, signal)
  }

  /** `GET /api/v3/series` -> normalized series list with mapped paths (in-memory cached). */
  async listSeries(signal?: AbortSignal): Promise<SonarrSeries[]> {
    const config = await requireEnabledArrConfig(this.ctx)
    const sig = arrConfigSignature(config)
    const cached = this.ctx.cache.get<SonarrSeries[]>(cacheKeySeries(), sig)
    if (cached !== undefined) return cached

    const body = await executeArrRequest(this.ctx, 'GET', '/api/v3/series', {
      config,
      expectJson: true,
      signal
    })
    const parsed = seriesListSchema.safeParse(body)
    if (!parsed.success) {
      const msg = 'Sonarr returned an unexpected /api/v3/series response'
      this.ctx.log.error(msg)
      throw new SonarrError('UNREACHABLE', msg)
    }

    const knownById = new Map<number, ArrKnownImageMap>()
    const result: SonarrSeries[] = parsed.data.flatMap((item) => {
      const rawPath = item.path?.trim() ?? ''
      if (item.id <= 0 || !rawPath) return []
      const knownImages = extractArrKnownImages(item.images)
      if (knownImages.poster || knownImages.fanart) {
        knownById.set(item.id, knownImages)
      }
      return [
        {
          id: item.id,
          title: item.title,
          year: item.year ?? 0,
          tmdbId: item.tmdbId && item.tmdbId > 0 ? item.tmdbId : null,
          tvdbId: item.tvdbId && item.tvdbId > 0 ? item.tvdbId : null,
          imdbId: item.imdbId?.trim() || null,
          path: mapPath(rawPath, config.pathMappings),
          audioLanguage: normalizeArrLanguage(item.originalLanguage?.name),
          status: item.status?.trim() || null,
          overview: item.overview?.trim() || null,
          added: item.added?.trim() || null,
          tags: item.tags?.filter((tagId) => Number.isInteger(tagId) && tagId > 0) ?? [],
          posterUrl: knownImages.poster ? arrArtworkUrl('sonarr', item.id, 'poster') : null,
          backdropUrl: knownImages.fanart ? arrArtworkUrl('sonarr', item.id, 'fanart') : null
        }
      ]
    })

    this.ctx.knownArtwork?.replace(sig, knownById)
    this.ctx.cache.set(cacheKeySeries(), sig, result)
    return [...result]
  }

  /** `GET /api/v3/episode?seriesId=<id>` -> normalized episodes for one series (in-memory cached). */
  async listEpisodes(seriesId: number, signal?: AbortSignal): Promise<SonarrEpisode[]> {
    if (!Number.isInteger(seriesId) || seriesId <= 0) {
      throw new AppError('INVALID_INPUT', 'Invalid Sonarr series ID')
    }
    const config = await requireEnabledArrConfig(this.ctx)
    const sig = arrConfigSignature(config)
    const key = cacheKeyEpisodes(seriesId)
    const cached = this.ctx.cache.get<SonarrEpisode[]>(key, sig)
    if (cached !== undefined) return cached

    const body = await executeArrRequest(this.ctx, 'GET', `/api/v3/episode?seriesId=${seriesId}`, {
      config,
      expectJson: true,
      signal
    })
    const parsed = episodesListSchema.safeParse(body)
    if (!parsed.success) {
      const msg = 'Sonarr returned an unexpected /api/v3/episode response'
      this.ctx.log.error(msg)
      throw new SonarrError('UNREACHABLE', msg)
    }

    const result: SonarrEpisode[] = parsed.data.map((ep) => ({
      id: ep.id,
      seriesId: ep.seriesId,
      episodeFileId: ep.episodeFileId && ep.episodeFileId > 0 ? ep.episodeFileId : null,
      seasonNumber: ep.seasonNumber,
      episodeNumber: ep.episodeNumber,
      title: ep.title?.trim() ?? '',
      hasFile: ep.hasFile ?? Boolean(ep.episodeFileId && ep.episodeFileId > 0),
      airDate: ep.airDate?.trim() || null,
      overview: ep.overview?.trim() || null
    }))

    this.ctx.cache.set(key, sig, result)
    return [...result]
  }

  /** `GET /api/v3/episodefile?seriesId=<id>` -> normalized episode files with mapped paths and `mediaInfo` languages. */
  async listEpisodeFiles(seriesId: number, signal?: AbortSignal): Promise<SonarrEpisodeFile[]> {
    if (!Number.isInteger(seriesId) || seriesId <= 0) {
      throw new AppError('INVALID_INPUT', 'Invalid Sonarr series ID')
    }
    const config = await requireEnabledArrConfig(this.ctx)
    const sig = arrConfigSignature(config)
    const key = cacheKeyEpisodeFiles(seriesId)
    const cached = this.ctx.cache.get<SonarrEpisodeFile[]>(key, sig)
    if (cached !== undefined) return cached

    const body = await executeArrRequest(
      this.ctx,
      'GET',
      `/api/v3/episodefile?seriesId=${seriesId}`,
      {
        config,
        expectJson: true,
        signal
      }
    )
    const parsed = episodeFilesListSchema.safeParse(body)
    if (!parsed.success) {
      const msg = 'Sonarr returned an unexpected /api/v3/episodefile response'
      this.ctx.log.error(msg)
      throw new SonarrError('UNREACHABLE', msg)
    }

    const result: SonarrEpisodeFile[] = parsed.data.flatMap((file) => {
      const rawPath = file.path?.trim() ?? ''
      if (file.id <= 0 || !rawPath) return []
      const audioFromMedia = parseArrMediaLanguages(file.mediaInfo?.audioLanguages)[0] ?? null
      const audioFromFile = normalizeArrLanguage(file.languages?.[0]?.name)
      const dto: SonarrEpisodeFile = {
        id: file.id,
        seriesId: file.seriesId,
        seasonNumber: file.seasonNumber ?? 0,
        path: mapPath(rawPath, config.pathMappings),
        embeddedSubtitles: parseArrMediaLanguages(
          file.mediaInfo?.subtitles,
          file.mediaInfo?.subtitleStreams
        ),
        audioLanguage: audioFromMedia ?? audioFromFile
      }
      return [
        attachEmbeddedSubtitleDetails(
          dto,
          parseArrEmbeddedSubtitleDetails(
            file.mediaInfo?.subtitles,
            file.mediaInfo?.subtitleStreams
          )
        )
      ]
    })

    this.ctx.cache.set(key, sig, result)
    return [...result]
  }

  /** `POST /api/v3/command` `{ name: "RescanSeries", seriesId }` and invalidates that series' cache. */
  async rescanSeries(seriesId: number, signal?: AbortSignal): Promise<void> {
    if (!Number.isInteger(seriesId) || seriesId <= 0) {
      throw new AppError('INVALID_INPUT', 'Invalid Sonarr series ID')
    }
    const config = await requireEnabledArrConfig(this.ctx)
    await executeArrRequest(this.ctx, 'POST', '/api/v3/command', {
      config,
      body: { name: 'RescanSeries', seriesId },
      expectJson: false,
      signal
    })
    this.invalidateSeries(seriesId)
  }
}
