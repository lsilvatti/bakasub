import type {
  IntegrationConfig,
  Job,
  JobStatus,
  LibraryItemWarning,
  LibrarySubtitle,
  MovieCoverage,
  RadarrLibraryListRequest,
  RadarrLibraryListResponse,
  RadarrLibraryMovieItem,
  RadarrMovieDetail,
  SeriesCoverage,
  SonarrEpisodeItem,
  SonarrLibraryListRequest,
  SonarrLibraryListResponse,
  SonarrLibrarySeriesItem,
  SonarrSeriesDetail
} from '../../shared/ipc-contract'
import { AppError } from '../errors'
import type { EventBus } from '../events/event-bus'
import { trackJobTransition } from '../jobs/job-transitions'
import { logger, type ScopedLogger } from '../logging/logger'
import { canonicalTag } from '../media/languages'
import { arrConfigSignature, getEmbeddedSubtitleDetails, resolveArrTargetLang } from './arr-client'
import { resolveRadarrMovieIds, resolveSonarrSeriesIds } from './arr-rescan'
import {
  buildEmbeddedSubtitles,
  createDirScanner,
  isCoveredBySubtitles,
  type DirScanner,
  type ReaddirFn
} from './arr-subtitles'
import { NO_BAZARR_RULES, type BazarrRules } from './bazarr-library'
import type { BazarrLanguageEquivalence } from './bazarr-languages'
import type { RadarrClient, RadarrMovie } from './radarr-client'
import type { SonarrClient, SonarrEpisode, SonarrEpisodeFile, SonarrSeries } from './sonarr-client'

export const ARR_COVERAGE_TTL_MS = 6 * 60 * 60 * 1000
export const ARR_MAX_CONCURRENT = 4

export type QueuePriority = 'high' | 'normal'

interface SemaphoreWaiter {
  priority: QueuePriority
  resolve: () => void
  reject: (err: unknown) => void
  cleanup?: () => void
}

/**
 * Bounded async concurrency gate with two priority tiers (`high` > `normal`).
 * Ensures at most `maxConcurrent` operations execute simultaneously per service.
 */
export class PrioritySemaphore {
  private active = 0
  private readonly highWaiters: SemaphoreWaiter[] = []
  private readonly normalWaiters: SemaphoreWaiter[] = []

  constructor(private readonly maxConcurrent = ARR_MAX_CONCURRENT) {
    if (!Number.isInteger(maxConcurrent) || maxConcurrent < 1) {
      throw new Error(`Invalid maxConcurrent: ${maxConcurrent}`)
    }
  }

  get inFlightCount(): number {
    return this.active
  }

  async run<T>(priority: QueuePriority, fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    await this.acquire(priority, signal)
    try {
      return await fn()
    } finally {
      this.release()
    }
  }

  acquire(priority: QueuePriority, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      return Promise.reject(new AppError('CANCELLED', 'Operation cancelled'))
    }
    if (this.active < this.maxConcurrent) {
      this.active++
      return Promise.resolve()
    }
    return new Promise<void>((resolve, reject) => {
      const waiter: SemaphoreWaiter = { priority, resolve, reject }
      const queue = priority === 'high' ? this.highWaiters : this.normalWaiters
      queue.push(waiter)

      if (signal) {
        const onAbort = (): void => {
          const idx = queue.indexOf(waiter)
          if (idx !== -1) queue.splice(idx, 1)
          reject(new AppError('CANCELLED', 'Operation cancelled'))
        }
        signal.addEventListener('abort', onAbort, { once: true })
        waiter.cleanup = () => signal.removeEventListener('abort', onAbort)
      }
    })
  }

  release(): void {
    const next = this.highWaiters.shift() ?? this.normalWaiters.shift()
    if (next) {
      next.cleanup?.()
      next.resolve()
      return
    }
    this.active = Math.max(0, this.active - 1)
  }
}

/** How long a fatal warmup error (401/403, disabled, unsupported) is replayed by `listSeries`. */
export const ARR_FATAL_ERROR_HOLD_MS = 30_000

export function isFatalArrError(err: unknown): boolean {
  if (!err || typeof err !== 'object' || !('code' in err)) return false
  const code = String(err.code)
  return (
    code === 'DISABLED' ||
    code === 'UNCONFIGURED' ||
    code === 'UNAUTHORIZED' ||
    code === 'UNSUPPORTED_VERSION'
  )
}

function errorSummary(err: unknown): { code: string; message: string } {
  if (err && typeof err === 'object' && 'code' in err && typeof err.code === 'string') {
    return {
      code: err.code,
      message: err instanceof Error ? err.message : String(err)
    }
  }
  return {
    code: 'UNREACHABLE',
    message: err instanceof Error ? err.message : 'Unknown error'
  }
}

/** Never throws: Bazarr unreachable or misconfigured means plain coverage. */
async function loadBazarrRules(
  provider: BazarrRulesProvider | undefined,
  log: Pick<ScopedLogger, 'warn'>,
  refresh: boolean
): Promise<BazarrRules> {
  if (!provider) return NO_BAZARR_RULES
  try {
    return await provider({ refresh })
  } catch (err) {
    log.warn('bazarr language rules unavailable for coverage', err)
    return NO_BAZARR_RULES
  }
}

function normalizeTargetLangOverride(raw: string | undefined): string | undefined {
  if (raw === undefined) return undefined
  const trimmed = raw.trim()
  if (!trimmed) return undefined
  const canonical = canonicalTag(trimmed)
  if (!canonical) {
    throw new AppError('INVALID_INPUT', `Invalid target language: ${raw}`)
  }
  return canonical
}

class UpdateBatcher {
  private readonly ids = new Set<number>()
  private timer: NodeJS.Timeout | null = null

  constructor(
    private readonly service: 'sonarr' | 'radarr',
    private readonly emit?: Pick<EventBus, 'emit'>,
    private readonly delayMs = 25
  ) {}

  push(id: number): void {
    if (!this.emit) return
    this.ids.add(id)
    if (this.delayMs <= 0) {
      this.flush()
      return
    }
    if (!this.timer) {
      this.timer = setTimeout(() => this.flush(), this.delayMs)
      this.timer.unref?.()
    }
  }

  emitInvalidated(ids: number[]): void {
    if (!this.emit) return
    this.emit.emit('library:coverage-updated', {
      service: this.service,
      ids,
      invalidated: true
    })
  }

  flush(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    if (!this.emit || this.ids.size === 0) return
    const batch = [...this.ids]
    this.ids.clear()
    this.emit.emit('library:coverage-updated', {
      service: this.service,
      ids: batch
    })
  }

  clear(): void {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    this.ids.clear()
  }
}

/**
 * Bazarr's language rules for the Library. `refresh` re-reads them (the user's Refresh); without
 * it the index answers from its own cache and reads only when cold or past 6 h.
 */
export type BazarrRulesProvider = (opts?: { refresh?: boolean }) => Promise<BazarrRules>

/** What Bazarr says about one item, as coverage needs it. */
interface ItemBazarrRules {
  /** `false` only when Bazarr knows the item and wants no (countable) language for it. */
  wanted: boolean
  /** Applied only to items Bazarr knows: for the rest, coverage works as without Bazarr. */
  equivalences: readonly BazarrLanguageEquivalence[]
}

const NO_ITEM_RULES: ItemBazarrRules = { wanted: true, equivalences: [] }

function itemBazarrRules(rules: BazarrRules, path: string | null | undefined): ItemBazarrRules {
  if (!rules.available || !path) return NO_ITEM_RULES
  const rule = rules.ruleFor(path)
  if (!rule) return NO_ITEM_RULES
  return { wanted: rule.wanted, equivalences: rule.wanted ? rules.equivalences : [] }
}

export interface ArrLibraryCommonOptions {
  getDefaultTargetLang: () => Promise<string | null>
  /** Bazarr language rules (equivalences + "not wanted"); absent = coverage ignores Bazarr. */
  getBazarrRules?: BazarrRulesProvider
  events?: Pick<EventBus, 'emit'>
  readdir?: ReaddirFn
  log?: Pick<ScopedLogger, 'warn'>
  cacheTtlMs?: number
  maxConcurrent?: number
  now?: () => number
  eventBatchMs?: number
}

// ---------------------------------------------------------------------------
// Sonarr Library & Coverage Service
// ---------------------------------------------------------------------------

export type SonarrLibraryClient = Pick<
  SonarrClient,
  'listSeries' | 'listEpisodes' | 'listEpisodeFiles' | 'invalidate' | 'invalidateSeries'
>

export interface SonarrLibraryOptions extends ArrLibraryCommonOptions {
  sonarr: SonarrLibraryClient
  getConfig: () => Promise<IntegrationConfig>
  hasApiKey: () => Promise<boolean>
}

interface RawDiscoveredEpisode {
  id: number
  seriesId: number
  episodeFileId: number
  seasonNumber: number
  episodeNumber: number
  title: string
  airDate: string | null
  overview: string | null
  path: string
  audioLanguage: string | null
  fileMissing: boolean
  warnings: LibraryItemWarning[]
  subtitles: LibrarySubtitle[]
}

type CachedSeriesEntry =
  | {
      kind: 'ready'
      expiresAt: number
      sig: string
      episodes: readonly RawDiscoveredEpisode[]
    }
  | {
      kind: 'error'
      expiresAt: number
      sig: string
      code: string
      message: string
    }

function buildSeriesEpisodes(
  episodes: readonly SonarrEpisode[],
  files: readonly SonarrEpisodeFile[],
  scanner: DirScanner
): Promise<RawDiscoveredEpisode[]> {
  const fileById = new Map<number, SonarrEpisodeFile>(files.map((f) => [f.id, f]))
  const fileScanCache = new Map<number, Promise<Awaited<ReturnType<DirScanner['scanFile']>>>>()

  const scanEpisodeFile = (
    file: SonarrEpisodeFile
  ): Promise<Awaited<ReturnType<DirScanner['scanFile']>>> => {
    const existing = fileScanCache.get(file.id)
    if (existing) return existing
    const embedded = buildEmbeddedSubtitles(
      file.embeddedSubtitles,
      getEmbeddedSubtitleDetails(file)
    )
    const p = scanner.scanFile(file.path, embedded)
    fileScanCache.set(file.id, p)
    return p
  }

  const withFiles = episodes.filter((ep) => ep.hasFile && ep.episodeFileId !== null)
  return Promise.all(
    withFiles.map(async (ep): Promise<RawDiscoveredEpisode> => {
      const fileId = ep.episodeFileId!
      const file = fileById.get(fileId)
      if (!file) {
        return {
          id: ep.id,
          seriesId: ep.seriesId,
          episodeFileId: fileId,
          seasonNumber: ep.seasonNumber,
          episodeNumber: ep.episodeNumber,
          title: ep.title,
          airDate: ep.airDate,
          overview: ep.overview,
          path: '',
          audioLanguage: null,
          fileMissing: true,
          warnings: [],
          subtitles: []
        }
      }
      const scanned = await scanEpisodeFile(file)
      return {
        id: ep.id,
        seriesId: ep.seriesId,
        episodeFileId: fileId,
        seasonNumber: ep.seasonNumber,
        episodeNumber: ep.episodeNumber,
        title: ep.title,
        airDate: ep.airDate,
        overview: ep.overview,
        path: file.path,
        audioLanguage: file.audioLanguage,
        fileMissing: scanned.fileMissing,
        warnings: scanned.warnings,
        subtitles: scanned.subtitles
      }
    })
  )
}

function summarizeSeriesCoverage(
  entry: CachedSeriesEntry | undefined,
  targetLang: string | null,
  bazarr: ItemBazarrRules = NO_ITEM_RULES
): SeriesCoverage {
  if (!bazarr.wanted) return { state: 'not_wanted' }
  if (!entry) return { state: 'pending' }
  if (entry.kind === 'error') {
    return { state: 'error', code: entry.code, message: entry.message }
  }
  let covered = 0
  let missingFiles = 0
  let warningsCount = 0
  for (const ep of entry.episodes) {
    if (ep.fileMissing) missingFiles++
    warningsCount += ep.warnings.length
    if (isCoveredBySubtitles(ep.subtitles, targetLang, bazarr.equivalences)) covered++
  }
  return {
    state: 'ready',
    covered,
    total: entry.episodes.length,
    missingFiles,
    warningsCount
  }
}

function toSeriesDto(series: SonarrSeries): Omit<SonarrLibrarySeriesItem, 'coverage'> {
  return {
    id: series.id,
    title: series.title,
    year: series.year,
    tmdbId: series.tmdbId,
    tvdbId: series.tvdbId,
    imdbId: series.imdbId,
    path: series.path,
    audioLanguage: series.audioLanguage,
    status: series.status,
    overview: series.overview,
    added: series.added,
    posterUrl: series.posterUrl,
    backdropUrl: series.backdropUrl
  }
}

/**
 * Manages Sonarr subtitle discovery, target-language coverage (`X/Y`), 6-hour in-memory cache,
 * visibility-prioritized background queue, and max-4 concurrent Sonarr API request throttling.
 */
export class SonarrLibraryService {
  private readonly cacheTtlMs: number
  private readonly maxConcurrent: number
  private readonly now: () => number
  private readonly log: Pick<ScopedLogger, 'warn'>
  private readonly httpLimiter: PrioritySemaphore
  private readonly batcher: UpdateBatcher

  private readonly cache = new Map<number, CachedSeriesEntry>()
  private readonly inFlight = new Map<number, Promise<CachedSeriesEntry>>()
  private readonly itemVersions = new Map<number, number>()

  private knownSeries: SonarrSeries[] = []
  /** Series Bazarr does not want, as of the last list: kept out of the background queue. */
  private readonly notWantedSeries = new Set<number>()
  private knownSeriesSig: string | null = null
  private knownSeriesExpiresAt = 0
  private pendingVisible: number[] = []
  private pendingBackground: number[] = []
  private backgroundHead = 0
  private readonly queuedIds = new Set<number>()

  private generation = 0
  private activeWorkers = 0
  private warmupAbort: AbortController | null = null
  private fatalError: { error: unknown; sig: string; expiresAt: number } | null = null
  private disposed = false

  constructor(private readonly o: SonarrLibraryOptions) {
    this.cacheTtlMs = o.cacheTtlMs ?? ARR_COVERAGE_TTL_MS
    this.maxConcurrent = o.maxConcurrent ?? ARR_MAX_CONCURRENT
    this.now = o.now ?? Date.now
    this.log = o.log ?? logger.http
    this.httpLimiter = new PrioritySemaphore(this.maxConcurrent)
    this.batcher = new UpdateBatcher('sonarr', o.events, o.eventBatchMs)
  }

  /** Current in-flight HTTP call count (useful in tests and diagnostics). */
  get activeRequests(): number {
    return this.httpLimiter.inFlightCount
  }

  /**
   * Non-blocking boot warmup: if Sonarr is enabled and configured, fetches the series list
   * and starts background coverage calculation (<= 4 concurrent requests). Safe to call on boot.
   */
  async warmup(): Promise<void> {
    if (this.disposed) return
    const [config, hasKey] = await Promise.all([this.o.getConfig(), this.o.hasApiKey()])
    if (!config.enabled || !config.url.trim() || !hasKey || this.disposed) return

    const gen = this.generation
    const sig = arrConfigSignature(config)
    const signal = this.ensureWarmupSignal()
    try {
      const series = await this.httpLimiter.run(
        'normal',
        () => this.o.sonarr.listSeries(signal),
        signal
      )
      if (this.disposed || gen !== this.generation) return
      this.knownSeries = series
      this.knownSeriesSig = sig
      this.knownSeriesExpiresAt = this.now() + this.cacheTtlMs
      this.enqueueMissing(
        series.map((s) => s.id),
        sig
      )
      this.kickWorkers(sig)
    } catch (err) {
      if (this.disposed || gen !== this.generation) return
      if (!isFatalArrError(err)) {
        this.log.warn('sonarr background warmup failed', err)
      }
    }
  }

  /** Lists Sonarr series with cached coverage (`pending` while computing) and prioritizes visible rows. */
  async listSeries(input?: SonarrLibraryListRequest): Promise<SonarrLibraryListResponse> {
    if (input?.refresh) {
      this.o.sonarr.invalidate()
      this.invalidateAll({ emit: false })
    }

    const targetOverride = normalizeTargetLangOverride(input?.targetLang)
    const [config, globalDefault] = await Promise.all([
      this.o.getConfig(),
      targetOverride !== undefined ? Promise.resolve(null) : this.o.getDefaultTargetLang()
    ])
    const sig = arrConfigSignature(config)
    // A fatal coverage error invalidated the cached list: replay it instead of re-enqueueing
    // the whole library while the credentials are still being rejected.
    const fatal = this.activeFatalError(sig)
    if (fatal !== undefined) throw fatal
    // Read alongside the series list; on failure it resolves to "no rules", never rejects.
    const bazarrPromise = loadBazarrRules(this.o.getBazarrRules, this.log, input?.refresh === true)
    const seriesList = await this.httpLimiter.run('high', () => this.o.sonarr.listSeries())
    const bazarrRules = await bazarrPromise
    this.knownSeries = seriesList
    this.knownSeriesSig = sig
    this.knownSeriesExpiresAt = this.now() + this.cacheTtlMs

    const rulesBySeries = new Map<number, ItemBazarrRules>()
    this.notWantedSeries.clear()
    for (const series of seriesList) {
      const rules = itemBazarrRules(bazarrRules, series.path)
      rulesBySeries.set(series.id, rules)
      if (!rules.wanted) this.notWantedSeries.add(series.id)
    }

    this.pruneStaleCache(sig)
    // A series Bazarr does not want gets no X/Y: no episode lists, nothing queued for it.
    this.enqueueMissing(
      seriesList.filter((s) => !this.notWantedSeries.has(s.id)).map((s) => s.id),
      sig
    )
    if (input?.visibleIds?.length) {
      this.promoteVisible(
        input.visibleIds.filter((id) => !this.notWantedSeries.has(id)),
        sig
      )
    }
    this.kickWorkers(sig)

    let pendingCount = 0
    const items: SonarrLibrarySeriesItem[] = seriesList.map((series) => {
      const entry = this.getValidCache(series.id, sig)
      const itemTargetLang =
        targetOverride ?? resolveArrTargetLang(config, series.tags, globalDefault)
      const coverage = summarizeSeriesCoverage(
        entry,
        itemTargetLang,
        rulesBySeries.get(series.id) ?? NO_ITEM_RULES
      )
      if (coverage.state === 'pending') pendingCount++
      return { ...toSeriesDto(series), targetLang: itemTargetLang, coverage }
    })

    return {
      targetLang: targetOverride ?? config.defaultTargetLang ?? globalDefault,
      items,
      computing:
        pendingCount > 0 &&
        (this.activeWorkers > 0 || this.queuedIds.size > 0 || this.inFlight.size > 0),
      pendingCount
    }
  }

  /** Promotes currently visible series IDs to the front of the background queue. */
  async prioritize(seriesIds: readonly number[]): Promise<{ queued: number }> {
    const config = await this.o.getConfig()
    if (!config.enabled || !config.url.trim()) return { queued: 0 }
    const sig = arrConfigSignature(config)
    this.pruneStaleCache(sig)
    const promoted = this.promoteVisible(
      seriesIds.filter((id) => !this.notWantedSeries.has(id)),
      sig
    )
    this.kickWorkers(sig)
    return { queued: promoted }
  }

  /** Fetches full episode list with embedded/external subtitles and coverage for one series. */
  async getSeriesDetail(input: {
    seriesId: number
    targetLang?: string
    refresh?: boolean
  }): Promise<SonarrSeriesDetail> {
    if (!Number.isInteger(input.seriesId) || input.seriesId <= 0) {
      throw new AppError('INVALID_INPUT', 'Invalid Sonarr series ID')
    }
    if (input.refresh) {
      this.o.sonarr.invalidateSeries(input.seriesId)
      this.invalidateSeries(input.seriesId)
    }

    const targetOverride = normalizeTargetLangOverride(input.targetLang)
    const [config, globalDefault] = await Promise.all([
      this.o.getConfig(),
      targetOverride !== undefined ? Promise.resolve(null) : this.o.getDefaultTargetLang()
    ])
    const sig = arrConfigSignature(config)

    let entry = this.getValidCache(input.seriesId, sig)
    let series =
      entry && this.knownSeriesSig === sig && this.now() < this.knownSeriesExpiresAt
        ? this.knownSeries.find((s) => s.id === input.seriesId)
        : undefined
    if (!series) {
      const seriesList = await this.httpLimiter.run('high', () => this.o.sonarr.listSeries())
      this.knownSeries = seriesList
      this.knownSeriesSig = sig
      this.knownSeriesExpiresAt = this.now() + this.cacheTtlMs
      series = seriesList.find((s) => s.id === input.seriesId)
      if (!series) {
        throw new AppError('INVALID_INPUT', `Sonarr series ${input.seriesId} not found`)
      }
    }

    const targetLang = targetOverride ?? resolveArrTargetLang(config, series.tags, globalDefault)
    const bazarr = itemBazarrRules(
      await loadBazarrRules(this.o.getBazarrRules, this.log, false),
      series.path
    )

    if (!entry || entry.kind === 'error') {
      entry = await this.computeAndCacheSeries(input.seriesId, 'high', sig)
      if (entry.kind === 'error') {
        throw new AppError((entry.code as never) || 'SONARR_HTTP', entry.message)
      }
    }

    const episodes: SonarrEpisodeItem[] = entry.episodes.map((ep) => ({
      ...ep,
      covered: isCoveredBySubtitles(ep.subtitles, targetLang, bazarr.equivalences)
    }))

    let covered = 0
    let missingFiles = 0
    let warningsCount = 0
    for (const ep of episodes) {
      if (ep.fileMissing) missingFiles++
      warningsCount += ep.warnings.length
      if (ep.covered) covered++
    }

    return {
      series: toSeriesDto(series),
      targetLang,
      notWanted: !bazarr.wanted,
      coverage: {
        covered,
        total: episodes.length,
        missingFiles,
        warningsCount
      },
      episodes
    }
  }

  /** Invalidates a single series' coverage cache (hook for jobs and #205 rescan). */
  invalidateSeries(seriesId: number): void {
    this.itemVersions.set(seriesId, (this.itemVersions.get(seriesId) ?? 0) + 1)
    this.cache.delete(seriesId)
    this.batcher.emitInvalidated([seriesId])
  }

  /**
   * Bazarr's rules or integration settings changed: coverage is derived from them on every list
   * read (the 6 h cache holds only the scanned subtitles), so nothing is dropped. Tells the
   * renderer to refetch the lists.
   */
  notifyRulesChanged(): void {
    this.batcher.emitInvalidated([])
  }

  /** Clears all cached series coverage and aborts pending background warmup. */
  invalidateAll(opts?: { emit?: boolean }): void {
    this.generation++
    this.abortWarmup()
    this.fatalError = null
    this.cache.clear()
    this.inFlight.clear()
    this.knownSeries = []
    this.knownSeriesSig = null
    this.knownSeriesExpiresAt = 0
    this.pendingVisible = []
    this.pendingBackground = []
    this.backgroundHead = 0
    this.queuedIds.clear()
    this.batcher.clear()
    if (opts?.emit !== false) {
      this.batcher.emitInvalidated([])
    }
  }

  /** Invalidates any known/cached series whose mapped folder contains one of `outputPaths`. */
  invalidateByPaths(outputPaths: readonly string[]): number[] {
    if (outputPaths.length === 0 || this.knownSeries.length === 0) return []
    const ids = resolveSonarrSeriesIds(outputPaths, this.knownSeries)
    for (const id of ids) {
      this.invalidateSeries(id)
    }
    return ids
  }

  dispose(): void {
    this.disposed = true
    this.invalidateAll({ emit: false })
  }

  private ensureWarmupSignal(): AbortSignal {
    if (!this.warmupAbort || this.warmupAbort.signal.aborted) {
      this.warmupAbort = new AbortController()
    }
    return this.warmupAbort.signal
  }

  private abortWarmup(): void {
    if (this.warmupAbort) {
      this.warmupAbort.abort()
      this.warmupAbort = null
    }
  }

  private getValidCache(seriesId: number, sig: string): CachedSeriesEntry | undefined {
    const entry = this.cache.get(seriesId)
    if (!entry) return undefined
    if (entry.sig !== sig || this.now() >= entry.expiresAt) {
      this.cache.delete(seriesId)
      return undefined
    }
    return entry
  }

  private pruneStaleCache(sig: string): void {
    const nowMs = this.now()
    for (const [id, entry] of this.cache) {
      if (entry.sig !== sig || nowMs >= entry.expiresAt) {
        this.cache.delete(id)
      }
    }
  }

  private enqueueMissing(ids: readonly number[], sig: string): void {
    for (const id of ids) {
      if (id <= 0) continue
      if (this.getValidCache(id, sig) || this.inFlight.has(id) || this.queuedIds.has(id)) continue
      this.queuedIds.add(id)
      this.pendingBackground.push(id)
    }
  }

  private promoteVisible(ids: readonly number[], sig: string): number {
    const toPromote: number[] = []
    const seen = new Set<number>()
    for (const id of ids) {
      if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue
      seen.add(id)
      if (this.getValidCache(id, sig) || this.inFlight.has(id)) continue
      toPromote.push(id)
    }
    if (toPromote.length === 0) return 0

    const promoteSet = new Set(toPromote)
    this.pendingVisible = [...toPromote, ...this.pendingVisible.filter((id) => !promoteSet.has(id))]
    for (const id of toPromote) {
      this.queuedIds.add(id)
    }
    return toPromote.length
  }

  private popNext(): number | undefined {
    while (this.pendingVisible.length > 0) {
      const id = this.pendingVisible.shift()!
      if (this.queuedIds.delete(id)) return id
    }
    while (this.backgroundHead < this.pendingBackground.length) {
      const id = this.pendingBackground[this.backgroundHead++]
      if (this.backgroundHead > 256 && this.backgroundHead * 2 >= this.pendingBackground.length) {
        this.pendingBackground = this.pendingBackground.slice(this.backgroundHead)
        this.backgroundHead = 0
      }
      if (this.queuedIds.delete(id)) return id
    }
    return undefined
  }

  private kickWorkers(sig: string): void {
    if (this.disposed) return
    const totalQueued = this.queuedIds.size
    if (totalQueued === 0) return

    const signal = this.ensureWarmupSignal()
    const targetWorkers = Math.min(this.maxConcurrent, this.activeWorkers + totalQueued)
    while (this.activeWorkers < targetWorkers) {
      this.activeWorkers++
      void this.runWorker(sig, signal).finally(() => {
        this.activeWorkers--
        if (this.activeWorkers === 0) {
          this.batcher.flush()
        }
      })
    }
  }

  private async runWorker(sig: string, signal: AbortSignal): Promise<void> {
    const gen = this.generation
    while (!this.disposed && !signal.aborted && gen === this.generation) {
      const seriesId = this.popNext()
      if (seriesId === undefined) return
      if (this.getValidCache(seriesId, sig)) continue

      try {
        await this.computeAndCacheSeries(seriesId, 'normal', sig, signal)
      } catch (err) {
        if (this.disposed || signal.aborted || gen !== this.generation) return
        if (isFatalArrError(err)) {
          this.handleFatalWarmupError(err, sig)
          return
        }
      }
    }
  }

  /**
   * A 401/403 (or disabled/unsupported) while computing coverage means every remaining series
   * would fail the same way. Stops the loop, drops the cached series list (client + service) and
   * emits `invalidated` so the renderer refetches and surfaces the error instead of leaving rows
   * on "pending" forever.
   */
  private handleFatalWarmupError(err: unknown, sig: string): void {
    this.log.warn('sonarr coverage warmup stopped by fatal error', err)
    const gen = this.generation
    // In production the client's invalidate listener calls invalidateAll() (which emits).
    this.o.sonarr.invalidate()
    if (this.generation === gen) this.invalidateAll()
    this.fatalError = { error: err, sig, expiresAt: this.now() + ARR_FATAL_ERROR_HOLD_MS }
  }

  private activeFatalError(sig: string): unknown {
    const fatal = this.fatalError
    if (!fatal) return undefined
    if (fatal.sig !== sig || this.now() >= fatal.expiresAt) {
      this.fatalError = null
      return undefined
    }
    return fatal.error
  }

  private computeAndCacheSeries(
    seriesId: number,
    priority: QueuePriority,
    sig: string,
    signal?: AbortSignal
  ): Promise<CachedSeriesEntry> {
    const existing = this.inFlight.get(seriesId)
    if (existing) return existing

    const gen = this.generation
    const itemVersion = this.itemVersions.get(seriesId) ?? 0

    const task = (async (): Promise<CachedSeriesEntry> => {
      try {
        // Sequential HTTP calls per series worker ensure <= maxConcurrent (4) open connections total.
        const episodes = await this.httpLimiter.run(
          priority,
          () => this.o.sonarr.listEpisodes(seriesId, signal),
          signal
        )
        const files = await this.httpLimiter.run(
          priority,
          () => this.o.sonarr.listEpisodeFiles(seriesId, signal),
          signal
        )
        const scanner = createDirScanner({ readdir: this.o.readdir, log: this.log })
        const discovered = await buildSeriesEpisodes(episodes, files, scanner)
        const entry: CachedSeriesEntry = {
          kind: 'ready',
          expiresAt: this.now() + this.cacheTtlMs,
          sig,
          episodes: discovered
        }
        if (
          !this.disposed &&
          gen === this.generation &&
          (this.itemVersions.get(seriesId) ?? 0) === itemVersion
        ) {
          this.cache.set(seriesId, entry)
          this.batcher.push(seriesId)
        }
        return entry
      } catch (err) {
        if (
          isFatalArrError(err) ||
          signal?.aborted ||
          (err instanceof AppError && err.code === 'CANCELLED')
        ) {
          throw err
        }
        const summary = errorSummary(err)
        const errEntry: CachedSeriesEntry = {
          kind: 'error',
          expiresAt: this.now() + Math.min(this.cacheTtlMs, 60_000),
          sig,
          code: summary.code,
          message: summary.message
        }
        if (
          !this.disposed &&
          gen === this.generation &&
          (this.itemVersions.get(seriesId) ?? 0) === itemVersion
        ) {
          this.cache.set(seriesId, errEntry)
          this.batcher.push(seriesId)
        }
        return errEntry
      } finally {
        this.inFlight.delete(seriesId)
      }
    })()

    this.inFlight.set(seriesId, task)
    return task
  }
}

// ---------------------------------------------------------------------------
// Radarr Library & Coverage Service
// ---------------------------------------------------------------------------

export type RadarrLibraryClient = Pick<RadarrClient, 'listMovies' | 'getMovie' | 'invalidate'>

export interface RadarrLibraryOptions extends ArrLibraryCommonOptions {
  radarr: RadarrLibraryClient
  getConfig: () => Promise<IntegrationConfig>
  hasApiKey: () => Promise<boolean>
}

interface CachedMovieEntry {
  expiresAt: number
  sig: string
  fileMissing: boolean
  warnings: LibraryItemWarning[]
  subtitles: LibrarySubtitle[]
}

function toMovieDto(movie: RadarrMovie): Omit<RadarrLibraryMovieItem, 'coverage'> {
  return {
    id: movie.id,
    title: movie.title,
    year: movie.year,
    tmdbId: movie.tmdbId,
    imdbId: movie.imdbId,
    hasFile: movie.hasFile,
    path: movie.path,
    filePath: movie.filePath,
    audioLanguage: movie.audioLanguage,
    overview: movie.overview,
    added: movie.added,
    posterUrl: movie.posterUrl,
    backdropUrl: movie.backdropUrl
  }
}

/** Library path Bazarr rules are looked up by: the movie file when known, else its folder. */
function movieRulesPath(movie: RadarrMovie): string {
  return movie.filePath || movie.path
}

function readyMovieCoverage(
  entry: CachedMovieEntry,
  targetLang: string | null,
  bazarr: ItemBazarrRules
): Extract<MovieCoverage, { state: 'ready' | 'not_wanted' }> {
  if (!bazarr.wanted) {
    return {
      state: 'not_wanted',
      fileMissing: entry.fileMissing,
      subtitles: entry.subtitles,
      warnings: entry.warnings
    }
  }
  return {
    state: 'ready',
    covered: isCoveredBySubtitles(entry.subtitles, targetLang, bazarr.equivalences),
    fileMissing: entry.fileMissing,
    subtitles: entry.subtitles,
    warnings: entry.warnings
  }
}

function summarizeMovieCoverage(
  movie: RadarrMovie,
  entry: CachedMovieEntry | undefined,
  targetLang: string | null,
  bazarr: ItemBazarrRules = NO_ITEM_RULES
): MovieCoverage {
  if (!movie.hasFile || !movie.filePath) {
    return { state: 'no-file' }
  }
  if (!entry) {
    return { state: 'pending' }
  }
  return readyMovieCoverage(entry, targetLang, bazarr)
}

/**
 * Manages Radarr subtitle discovery, target-language coverage, 6-hour in-memory cache,
 * visibility-prioritized background folder scanning, and max-4 concurrent worker throttling.
 */
export class RadarrLibraryService {
  private readonly cacheTtlMs: number
  private readonly maxConcurrent: number
  private readonly now: () => number
  private readonly log: Pick<ScopedLogger, 'warn'>
  private readonly limiter: PrioritySemaphore
  private readonly batcher: UpdateBatcher

  private readonly cache = new Map<number, CachedMovieEntry>()
  private readonly inFlight = new Map<number, Promise<CachedMovieEntry>>()
  private readonly itemVersions = new Map<number, number>()

  private knownMovies: RadarrMovie[] = []
  private knownMoviesById = new Map<number, RadarrMovie>()
  private pendingVisible: number[] = []
  private pendingBackground: number[] = []
  private backgroundHead = 0
  private readonly queuedIds = new Set<number>()

  private generation = 0
  private activeWorkers = 0
  private warmupAbort: AbortController | null = null
  private passScanner: DirScanner | null = null
  private disposed = false

  constructor(private readonly o: RadarrLibraryOptions) {
    this.cacheTtlMs = o.cacheTtlMs ?? ARR_COVERAGE_TTL_MS
    this.maxConcurrent = o.maxConcurrent ?? ARR_MAX_CONCURRENT
    this.now = o.now ?? Date.now
    this.log = o.log ?? logger.http
    this.limiter = new PrioritySemaphore(this.maxConcurrent)
    this.batcher = new UpdateBatcher('radarr', o.events, o.eventBatchMs)
  }

  /** Non-blocking boot warmup when Radarr is enabled and configured. */
  async warmup(): Promise<void> {
    if (this.disposed) return
    const [config, hasKey] = await Promise.all([this.o.getConfig(), this.o.hasApiKey()])
    if (!config.enabled || !config.url.trim() || !hasKey || this.disposed) return

    const gen = this.generation
    const sig = arrConfigSignature(config)
    const signal = this.ensureWarmupSignal()
    try {
      const movies = await this.limiter.run(
        'normal',
        () => this.o.radarr.listMovies(signal),
        signal
      )
      if (this.disposed || gen !== this.generation) return
      this.setKnownMovies(movies)
      this.enqueueMissing(movies, sig)
      this.kickWorkers(sig)
    } catch (err) {
      if (this.disposed || gen !== this.generation) return
      if (!isFatalArrError(err)) {
        this.log.warn('radarr background warmup failed', err)
      }
    }
  }

  /** Lists Radarr movies with cached coverage (`pending` while scanning) and prioritizes visible rows. */
  async listMovies(input?: RadarrLibraryListRequest): Promise<RadarrLibraryListResponse> {
    if (input?.refresh) {
      this.o.radarr.invalidate()
      this.invalidateAll({ emit: false })
    }

    const targetOverride = normalizeTargetLangOverride(input?.targetLang)
    const [config, globalDefault] = await Promise.all([
      this.o.getConfig(),
      targetOverride !== undefined ? Promise.resolve(null) : this.o.getDefaultTargetLang()
    ])
    const sig = arrConfigSignature(config)
    // Read alongside the movie list; on failure it resolves to "no rules", never rejects.
    const bazarrPromise = loadBazarrRules(this.o.getBazarrRules, this.log, input?.refresh === true)
    const movies = await this.limiter.run('high', () => this.o.radarr.listMovies())
    const bazarrRules = await bazarrPromise
    this.setKnownMovies(movies)

    this.pruneStaleCache(sig)
    this.enqueueMissing(movies, sig)
    if (input?.visibleIds?.length) {
      this.promoteVisible(input.visibleIds, sig)
    }
    this.kickWorkers(sig)

    let pendingCount = 0
    const items: RadarrLibraryMovieItem[] = movies.map((movie) => {
      const entry = this.getValidCache(movie.id, sig)
      const itemTargetLang =
        targetOverride ?? resolveArrTargetLang(config, movie.tags, globalDefault)
      const coverage = summarizeMovieCoverage(
        movie,
        entry,
        itemTargetLang,
        itemBazarrRules(bazarrRules, movieRulesPath(movie))
      )
      if (coverage.state === 'pending') pendingCount++
      return { ...toMovieDto(movie), targetLang: itemTargetLang, coverage }
    })

    return {
      targetLang: targetOverride ?? config.defaultTargetLang ?? globalDefault,
      items,
      computing:
        pendingCount > 0 &&
        (this.activeWorkers > 0 || this.queuedIds.size > 0 || this.inFlight.size > 0),
      pendingCount
    }
  }

  /** Promotes currently visible movie IDs to the front of the background queue. */
  async prioritize(movieIds: readonly number[]): Promise<{ queued: number }> {
    const config = await this.o.getConfig()
    if (!config.enabled || !config.url.trim()) return { queued: 0 }
    const sig = arrConfigSignature(config)
    this.pruneStaleCache(sig)
    const promoted = this.promoteVisible(movieIds, sig)
    this.kickWorkers(sig)
    return { queued: promoted }
  }

  /** Fetches full subtitle list (embedded + external) and coverage for one movie. */
  async getMovieDetail(input: {
    movieId: number
    targetLang?: string
    refresh?: boolean
  }): Promise<RadarrMovieDetail> {
    if (!Number.isInteger(input.movieId) || input.movieId <= 0) {
      throw new AppError('INVALID_INPUT', 'Invalid Radarr movie ID')
    }
    const targetOverride = normalizeTargetLangOverride(input.targetLang)
    const [config, globalDefault] = await Promise.all([
      this.o.getConfig(),
      targetOverride !== undefined ? Promise.resolve(null) : this.o.getDefaultTargetLang()
    ])
    const sig = arrConfigSignature(config)

    let movie: RadarrMovie | undefined
    if (input.refresh) {
      // Scoped refresh: refetch only this movie and drop only its coverage entry, so the other
      // movies keep their 6 h coverage cache and the background warmup keeps running.
      const fresh = await this.limiter.run('high', () => this.o.radarr.getMovie(input.movieId))
      this.dropMovieCoverage(input.movieId)
      if (fresh) this.upsertKnownMovie(fresh)
      else this.removeKnownMovie(input.movieId)
      movie = fresh ?? undefined
    } else {
      const movies = await this.limiter.run('high', () => this.o.radarr.listMovies())
      this.setKnownMovies(movies)
      movie = this.knownMoviesById.get(input.movieId)
    }
    if (!movie) {
      throw new AppError('INVALID_INPUT', `Radarr movie ${input.movieId} not found`)
    }

    const targetLang = targetOverride ?? resolveArrTargetLang(config, movie.tags, globalDefault)

    if (!movie.hasFile || !movie.filePath) {
      return {
        movie: toMovieDto(movie),
        targetLang,
        coverage: { state: 'no-file' }
      }
    }

    const bazarr = itemBazarrRules(
      await loadBazarrRules(this.o.getBazarrRules, this.log, false),
      movieRulesPath(movie)
    )
    let entry = this.getValidCache(movie.id, sig)
    if (!entry) {
      entry = await this.scanAndCacheMovie(movie, 'high', sig)
    }

    return {
      movie: toMovieDto(movie),
      targetLang,
      coverage: readyMovieCoverage(entry, targetLang, bazarr)
    }
  }

  /** Invalidates a single movie's coverage cache (hook for jobs and #205 rescan). */
  invalidateMovie(movieId: number): void {
    this.itemVersions.set(movieId, (this.itemVersions.get(movieId) ?? 0) + 1)
    this.cache.delete(movieId)
    this.passScanner = null
    this.batcher.emitInvalidated([movieId])
  }

  /**
   * Bazarr's rules or integration settings changed: coverage is derived from them on every list
   * read (the 6 h cache holds only the scanned subtitles), so nothing is dropped. Tells the
   * renderer to refetch the lists.
   */
  notifyRulesChanged(): void {
    this.batcher.emitInvalidated([])
  }

  /** Clears all cached movie coverage and aborts pending background work. */
  invalidateAll(opts?: { emit?: boolean }): void {
    this.generation++
    this.abortWarmup()
    this.cache.clear()
    this.inFlight.clear()
    this.knownMovies = []
    this.knownMoviesById.clear()
    this.pendingVisible = []
    this.pendingBackground = []
    this.backgroundHead = 0
    this.queuedIds.clear()
    this.passScanner = null
    this.batcher.clear()
    if (opts?.emit !== false) {
      this.batcher.emitInvalidated([])
    }
  }

  /** Invalidates any known movies whose folder/file matches one of `outputPaths`. */
  invalidateByPaths(outputPaths: readonly string[]): number[] {
    if (outputPaths.length === 0 || this.knownMovies.length === 0) return []
    const ids = resolveRadarrMovieIds(outputPaths, this.knownMovies)
    for (const id of ids) {
      this.invalidateMovie(id)
    }
    return ids
  }

  dispose(): void {
    this.disposed = true
    this.invalidateAll({ emit: false })
  }

  private setKnownMovies(movies: readonly RadarrMovie[]): void {
    this.knownMovies = [...movies]
    this.knownMoviesById = new Map(movies.map((m) => [m.id, m]))
  }

  private upsertKnownMovie(movie: RadarrMovie): void {
    const idx = this.knownMovies.findIndex((m) => m.id === movie.id)
    if (idx === -1) this.knownMovies.push(movie)
    else this.knownMovies[idx] = movie
    this.knownMoviesById.set(movie.id, movie)
  }

  private removeKnownMovie(movieId: number): void {
    this.knownMovies = this.knownMovies.filter((m) => m.id !== movieId)
    this.knownMoviesById.delete(movieId)
  }

  /**
   * Forgets one movie's coverage without emitting: bumps its item version so an in-flight scan
   * started before the refresh cannot write stale coverage back, and detaches that scan so the
   * caller starts a fresh one.
   */
  private dropMovieCoverage(movieId: number): void {
    this.itemVersions.set(movieId, (this.itemVersions.get(movieId) ?? 0) + 1)
    this.cache.delete(movieId)
    this.inFlight.delete(movieId)
  }

  private ensureWarmupSignal(): AbortSignal {
    if (!this.warmupAbort || this.warmupAbort.signal.aborted) {
      this.warmupAbort = new AbortController()
    }
    return this.warmupAbort.signal
  }

  private abortWarmup(): void {
    if (this.warmupAbort) {
      this.warmupAbort.abort()
      this.warmupAbort = null
    }
  }

  private getValidCache(movieId: number, sig: string): CachedMovieEntry | undefined {
    const entry = this.cache.get(movieId)
    if (!entry) return undefined
    if (entry.sig !== sig || this.now() >= entry.expiresAt) {
      this.cache.delete(movieId)
      return undefined
    }
    return entry
  }

  private pruneStaleCache(sig: string): void {
    const nowMs = this.now()
    for (const [id, entry] of this.cache) {
      if (entry.sig !== sig || nowMs >= entry.expiresAt) {
        this.cache.delete(id)
      }
    }
  }

  private enqueueMissing(movies: readonly RadarrMovie[], sig: string): void {
    for (const movie of movies) {
      if (!movie.hasFile || !movie.filePath) continue
      if (
        this.getValidCache(movie.id, sig) ||
        this.inFlight.has(movie.id) ||
        this.queuedIds.has(movie.id)
      ) {
        continue
      }
      this.queuedIds.add(movie.id)
      this.pendingBackground.push(movie.id)
    }
  }

  private promoteVisible(ids: readonly number[], sig: string): number {
    const toPromote: number[] = []
    const seen = new Set<number>()
    for (const id of ids) {
      if (!Number.isInteger(id) || id <= 0 || seen.has(id)) continue
      seen.add(id)
      const movie = this.knownMoviesById.get(id)
      if (!movie || !movie.hasFile || !movie.filePath) continue
      if (this.getValidCache(id, sig) || this.inFlight.has(id)) continue
      toPromote.push(id)
    }
    if (toPromote.length === 0) return 0

    const promoteSet = new Set(toPromote)
    this.pendingVisible = [...toPromote, ...this.pendingVisible.filter((id) => !promoteSet.has(id))]
    for (const id of toPromote) {
      this.queuedIds.add(id)
    }
    return toPromote.length
  }

  private popNext(): number | undefined {
    while (this.pendingVisible.length > 0) {
      const id = this.pendingVisible.shift()!
      if (this.queuedIds.delete(id)) return id
    }
    while (this.backgroundHead < this.pendingBackground.length) {
      const id = this.pendingBackground[this.backgroundHead++]
      if (this.backgroundHead > 256 && this.backgroundHead * 2 >= this.pendingBackground.length) {
        this.pendingBackground = this.pendingBackground.slice(this.backgroundHead)
        this.backgroundHead = 0
      }
      if (this.queuedIds.delete(id)) return id
    }
    return undefined
  }

  private kickWorkers(sig: string): void {
    if (this.disposed) return
    const totalQueued = this.queuedIds.size
    if (totalQueued === 0) return

    if (!this.passScanner) {
      this.passScanner = createDirScanner({ readdir: this.o.readdir, log: this.log })
    }

    const signal = this.ensureWarmupSignal()
    const targetWorkers = Math.min(this.maxConcurrent, this.activeWorkers + totalQueued)
    while (this.activeWorkers < targetWorkers) {
      this.activeWorkers++
      void this.runWorker(sig, signal).finally(() => {
        this.activeWorkers--
        if (this.activeWorkers === 0) {
          this.passScanner = null
          this.batcher.flush()
        }
      })
    }
  }

  private async runWorker(sig: string, signal: AbortSignal): Promise<void> {
    const gen = this.generation
    while (!this.disposed && !signal.aborted && gen === this.generation) {
      const movieId = this.popNext()
      if (movieId === undefined) return
      if (this.getValidCache(movieId, sig)) continue
      const movie = this.knownMoviesById.get(movieId)
      if (!movie || !movie.hasFile || !movie.filePath) continue

      await this.scanAndCacheMovie(
        movie,
        'normal',
        sig,
        signal,
        this.passScanner ?? undefined
      ).catch(() => undefined)
    }
  }

  private scanAndCacheMovie(
    movie: RadarrMovie,
    priority: QueuePriority,
    sig: string,
    signal?: AbortSignal,
    sharedScanner?: DirScanner
  ): Promise<CachedMovieEntry> {
    const existing = this.inFlight.get(movie.id)
    if (existing) return existing

    const gen = this.generation
    const itemVersion = this.itemVersions.get(movie.id) ?? 0

    // Self-reference so the finally only clears its own slot (a refresh may detach this scan).
    const self: { task?: Promise<CachedMovieEntry> } = {}
    const task = (async (): Promise<CachedMovieEntry> => {
      try {
        const scanned = await this.limiter.run(
          priority,
          async () => {
            const scanner =
              sharedScanner ?? createDirScanner({ readdir: this.o.readdir, log: this.log })
            const embedded = buildEmbeddedSubtitles(
              movie.embeddedSubtitles,
              getEmbeddedSubtitleDetails(movie)
            )
            return scanner.scanFile(movie.filePath!, embedded)
          },
          signal
        )
        const entry: CachedMovieEntry = {
          expiresAt: this.now() + this.cacheTtlMs,
          sig,
          fileMissing: scanned.fileMissing,
          warnings: scanned.warnings,
          subtitles: scanned.subtitles
        }
        if (
          !this.disposed &&
          gen === this.generation &&
          (this.itemVersions.get(movie.id) ?? 0) === itemVersion
        ) {
          this.cache.set(movie.id, entry)
          this.batcher.push(movie.id)
        }
        return entry
      } finally {
        if (this.inFlight.get(movie.id) === self.task) this.inFlight.delete(movie.id)
      }
    })()
    self.task = task

    this.inFlight.set(movie.id, task)
    return task
  }
}

const SUCCEEDED_JOB_STATUSES: ReadonlySet<JobStatus> = new Set([
  'completed',
  'completed-with-warnings'
])

/**
 * Listens to `jobs:progress` and immediately invalidates matching Sonarr/Radarr coverage cache
 * entries when a job completes with written outputs (before or alongside #205's delayed rescan).
 */
export function subscribeLibraryJobInvalidation(o: {
  events: Pick<EventBus, 'subscribe'>
  getJob: (id: string) => Promise<Pick<Job, 'id' | 'result'>>
  sonarrLibrary: Pick<SonarrLibraryService, 'invalidateByPaths'>
  radarrLibrary: Pick<RadarrLibraryService, 'invalidateByPaths'>
  log?: Pick<ScopedLogger, 'warn'>
}): () => void {
  const log = o.log ?? logger.jobs
  const lastStatus = new Map<string, JobStatus>()
  let chain: Promise<void> = Promise.resolve()
  let disposed = false

  const unsub = o.events.subscribe((event) => {
    if (disposed || event.channel !== 'jobs:progress') return
    const { id, status, restored } = event.payload
    if (!trackJobTransition(lastStatus, id, status)) return
    if (restored || !SUCCEEDED_JOB_STATUSES.has(status)) return

    chain = chain
      .then(async () => {
        if (disposed) return
        const job = await o.getJob(id)
        if (disposed) return
        const outputs = job.result?.outputs.filter((p) => p.length > 0) ?? []
        if (outputs.length === 0) return
        o.sonarrLibrary.invalidateByPaths(outputs)
        o.radarrLibrary.invalidateByPaths(outputs)
      })
      .catch((err: unknown) => {
        if (!disposed) log.warn(`library post-job invalidation failed for ${id}`, err)
      })
  })

  return () => {
    disposed = true
    unsub()
  }
}
