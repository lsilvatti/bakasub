import { inspectMappingPath, type ParsedMappingPath } from '../../shared/integration-validation'
import type { IntegrationConfig, PathMapping } from '../../shared/ipc-contract'
import { logger, type ScopedLogger } from '../logging/logger'
import type { BazarrClient, BazarrMovie, BazarrSeries } from './bazarr-client'
import type {
  BazarrItemRule,
  BazarrLanguageEquivalence,
  BazarrLanguageProfile
} from './bazarr-languages'
import { mapPath } from './path-mapping'

export type BazarrScanTarget = { kind: 'series'; id: number } | { kind: 'movie'; id: number }

export interface BazarrLibraryData {
  series: readonly BazarrSeries[]
  movies: readonly BazarrMovie[]
}

export type BazarrLibraryClient = Pick<
  BazarrClient,
  'listSeries' | 'listMovies' | 'readLanguageEquivalences' | 'listLanguageProfiles'
>

interface CompiledSeries {
  id: number
  profileId: number | null
  parsed: ParsedMappingPath
}

interface CompiledMovie {
  id: number
  profileId: number | null
  parsed: ParsedMappingPath
  stem: string
}

interface CompiledLibrary {
  series: CompiledSeries[]
  movies: CompiledMovie[]
}

function fileStem(segment: string): string {
  const dot = segment.lastIndexOf('.')
  return dot > 0 ? segment.slice(0, dot) : segment
}

function compileLibrary(
  data: BazarrLibraryData,
  pathMappings: readonly PathMapping[]
): CompiledLibrary {
  const series: CompiledSeries[] = []
  for (const item of data.series) {
    const mapped = mapPath(item.path, pathMappings)
    const inspected = inspectMappingPath(mapped)
    if (!inspected.ok) continue
    series.push({ id: item.sonarrSeriesId, profileId: item.profileId, parsed: inspected.parsed })
  }

  const movies: CompiledMovie[] = []
  for (const item of data.movies) {
    const mapped = mapPath(item.path, pathMappings)
    const inspected = inspectMappingPath(mapped)
    if (!inspected.ok || inspected.parsed.compareSegments.length === 0) continue
    const lastSeg = inspected.parsed.compareSegments[inspected.parsed.compareSegments.length - 1]
    movies.push({
      id: item.radarrId,
      profileId: item.profileId,
      parsed: inspected.parsed,
      stem: fileStem(lastSeg)
    })
  }

  return { series, movies }
}

function isStrictlyInsideFolder(output: ParsedMappingPath, folder: ParsedMappingPath): boolean {
  if (output.rootKey !== folder.rootKey) return false
  if (output.compareSegments.length <= folder.compareSegments.length) return false
  for (let i = 0; i < folder.compareSegments.length; i++) {
    if (output.compareSegments[i] !== folder.compareSegments[i]) return false
  }
  return true
}

function isSameParentFolder(output: ParsedMappingPath, file: ParsedMappingPath): boolean {
  if (output.rootKey !== file.rootKey) return false
  if (output.compareSegments.length !== file.compareSegments.length) return false
  const dirLen = file.compareSegments.length - 1
  for (let i = 0; i < dirLen; i++) {
    if (output.compareSegments[i] !== file.compareSegments[i]) return false
  }
  return true
}

/** `folder` is the directory that directly contains `file`. */
function isParentFolderOf(folder: ParsedMappingPath, file: ParsedMappingPath): boolean {
  if (folder.rootKey !== file.rootKey) return false
  if (folder.compareSegments.length !== file.compareSegments.length - 1) return false
  for (let i = 0; i < folder.compareSegments.length; i++) {
    if (folder.compareSegments[i] !== file.compareSegments[i]) return false
  }
  return true
}

function isSamePath(a: ParsedMappingPath, b: ParsedMappingPath): boolean {
  return (
    a.rootKey === b.rootKey &&
    a.compareSegments.length === b.compareSegments.length &&
    a.compareSegments.every((seg, i) => seg === b.compareSegments[i])
  )
}

type CompiledMatch =
  { kind: 'series'; entry: CompiledSeries } | { kind: 'movie'; entry: CompiledMovie }

/**
 * `output`: a file BakaSub wrote (strictly inside a series folder, or beside a movie file).
 * `item`: a Library path, which may also be the series folder itself, the movie file or the
 * movie's own folder.
 */
function matchCompiled(
  path: string,
  library: CompiledLibrary,
  mode: 'output' | 'item'
): CompiledMatch | null {
  const inspected = inspectMappingPath(path)
  if (!inspected.ok || inspected.parsed.compareSegments.length === 0) return null
  const output = inspected.parsed

  let bestSeries: CompiledSeries | null = null
  for (const entry of library.series) {
    const inside =
      isStrictlyInsideFolder(output, entry.parsed) ||
      (mode === 'item' && isSamePath(output, entry.parsed))
    if (!inside) continue
    if (
      !bestSeries ||
      entry.parsed.compareSegments.length > bestSeries.parsed.compareSegments.length
    ) {
      bestSeries = entry
    }
  }

  const sameDirMovies = library.movies.filter(
    (entry) =>
      isSameParentFolder(output, entry.parsed) ||
      (mode === 'item' && isParentFolderOf(output, entry.parsed))
  )
  let bestMovie: CompiledMovie | null = null
  if (sameDirMovies.length === 1) {
    bestMovie = sameDirMovies[0]
  } else if (sameDirMovies.length > 1) {
    const outFile = output.compareSegments[output.compareSegments.length - 1]
    const outStem = fileStem(outFile)
    // No fallback to sameDirMovies[0]: in a flat folder with several movies a wrong guess would
    // trigger scan-disk on the wrong title.
    bestMovie =
      sameDirMovies.find(
        (m) =>
          outFile === m.parsed.compareSegments[m.parsed.compareSegments.length - 1] ||
          outFile.startsWith(`${m.stem}.`) ||
          outStem === m.stem
      ) ?? null
  }

  if (bestSeries && bestMovie) {
    const movieDirDepth = bestMovie.parsed.compareSegments.length - 1
    return movieDirDepth >= bestSeries.parsed.compareSegments.length
      ? { kind: 'movie', entry: bestMovie }
      : { kind: 'series', entry: bestSeries }
  }
  if (bestMovie) return { kind: 'movie', entry: bestMovie }
  if (bestSeries) return { kind: 'series', entry: bestSeries }
  return null
}

function matchCompiledOutput(
  outputPath: string,
  library: CompiledLibrary
): BazarrScanTarget | null {
  const match = matchCompiled(outputPath, library, 'output')
  return match ? { kind: match.kind, id: match.entry.id } : null
}

/**
 * Pure matching helper: maps Bazarr's series/movie paths into BakaSub's filesystem via
 * `pathMappings` (Bazarr -> BakaSub) and resolves each output path to a deduplicated scan target.
 */
export function resolveBazarrTargets(
  paths: readonly string[],
  data: BazarrLibraryData,
  pathMappings: readonly PathMapping[]
): { targets: BazarrScanTarget[]; unmatched: string[] } {
  const compiled = compileLibrary(data, pathMappings)
  const byKey = new Map<string, BazarrScanTarget>()
  const unmatched: string[] = []

  for (const path of paths) {
    const match = matchCompiledOutput(path, compiled)
    if (match) {
      const key = `${match.kind}:${match.id}`
      if (!byKey.has(key)) byKey.set(key, match)
    } else {
      unmatched.push(path)
    }
  }

  return { targets: [...byKey.values()], unmatched }
}

/** What Bazarr wants, resolved per Library path. Never throws; "no rules" answers `null`. */
export interface BazarrRules {
  /** `false` when Bazarr is off, unreachable, denied (401/403) or its rules could not be read. */
  readonly available: boolean
  /** Bazarr's one-way language equivalences (BCP-47); `[]` when none or not exposed. */
  readonly equivalences: readonly BazarrLanguageEquivalence[]
  /** `null` = Bazarr does not know the work (or rules are unavailable). */
  ruleFor(path: string): BazarrItemRule | null
}

export const NO_BAZARR_RULES: BazarrRules = {
  available: false,
  equivalences: [],
  ruleFor: () => null
}

export interface BazarrRulesOptions {
  /** The user pressed Refresh: re-read now, ignoring the failure cooldown (still single-flight). */
  refresh?: boolean
  signal?: AbortSignal
}

interface BazarrLanguages {
  equivalences: BazarrLanguageEquivalence[]
  profiles: Map<number, BazarrLanguageProfile>
}

interface BazarrSnapshot {
  url: string
  data: BazarrLibraryData
  /**
   * `undefined`: never read (post-job reloads do not read them). `null`: the read failed, rules
   * stay unavailable while scans keep working.
   */
  languages: BazarrLanguages | null | undefined
  /** When `languages` was last read (not set while never read). Rules expire with the 6 h coverage cache. */
  languagesAt: number | undefined
  loadedAt: number
  compiledRules: { key: string; rules: BazarrRules } | null
}

function buildRules(snapshot: BazarrSnapshot, pathMappings: readonly PathMapping[]): BazarrRules {
  const languages = snapshot.languages
  if (!languages) return NO_BAZARR_RULES
  const compiled = compileLibrary(snapshot.data, pathMappings)
  return {
    available: true,
    equivalences: languages.equivalences,
    ruleFor(path) {
      const match = matchCompiled(path, compiled, 'item')
      if (!match) return null
      const { profileId } = match.entry
      if (profileId === null) return { wanted: false, languages: [] }
      const profile = languages.profiles.get(profileId)
      // A profile id Bazarr's own profile list does not know is inconsistent data: no rule.
      if (!profile) return null
      return { wanted: profile.languages.length > 0, languages: [...profile.languages] }
    }
  }
}

/**
 * In-memory index of Bazarr series and movies used to resolve BakaSub output paths
 * to `sonarrSeriesId` or `radarrId`, and to answer what Bazarr wants for a Library path
 * (`rules()`). On any cache miss, reloads the lists at most once per resolution pass and
 * ignores paths that remain outside Bazarr's libraries.
 *
 * Bazarr is never polled. The language rules (equivalences + profiles, 2 extra GETs) are read
 * only inside `rules()`, in the same reload as the lists: on a cold cache or the user's explicit
 * refresh. Post-job reloads keep the rules already read and never fetch them.
 */
export const BAZARR_MISS_RELOAD_COOLDOWN_MS = 60_000
/** Same validity as the Sonarr/Radarr coverage cache (`ARR_COVERAGE_TTL_MS`): rules are re-read on the next list load after it. */
export const BAZARR_RULES_TTL_MS = 6 * 60 * 60 * 1000

export class BazarrLibraryIndex {
  private cache: BazarrSnapshot | null = null
  private inFlightReload: { url: string; withRules: boolean; promise: Promise<void> } | null = null
  private lastFailure: { url: string; at: number } | null = null

  constructor(
    private readonly client: BazarrLibraryClient,
    private readonly now: () => number = Date.now,
    private readonly log: Pick<ScopedLogger, 'warn'> = logger.http
  ) {}

  invalidate(): void {
    this.cache = null
    this.lastFailure = null
  }

  /**
   * Language rules for the Library. The caller decides when to read (list load / Refresh) and
   * keeps the returned object for the whole list, so per-item lookups cost no request.
   * Bazarr off, unreachable, 401/403 or unparseable => `NO_BAZARR_RULES` (logged, never thrown).
   */
  async rules(config: IntegrationConfig, opts: BazarrRulesOptions = {}): Promise<BazarrRules> {
    if (!config.enabled || !config.url.trim()) {
      this.cache = null
      return NO_BAZARR_RULES
    }
    if (this.cache && this.cache.url !== config.url) this.cache = null

    const refresh = opts.refresh === true
    const coolingDown =
      !refresh &&
      this.lastFailure?.url === config.url &&
      this.now() - this.lastFailure.at < BAZARR_MISS_RELOAD_COOLDOWN_MS
    const cache = this.cache
    const expired =
      cache?.languages != null &&
      cache.languagesAt !== undefined &&
      this.now() - cache.languagesAt >= BAZARR_RULES_TTL_MS
    const needsLoad =
      refresh ||
      (!coolingDown && (!cache || cache.languages === undefined || expired)) ||
      // Unreadable rules on a warm cache retry only after the cooldown, never per item.
      (cache?.languages === null && this.now() - cache.loadedAt >= BAZARR_MISS_RELOAD_COOLDOWN_MS)
    if (needsLoad) {
      try {
        await this.reload(config.url, opts.signal, true)
      } catch (err) {
        this.lastFailure = { url: config.url, at: this.now() }
        // The client already logged the HTTP detail (without the key); this only marks the effect.
        this.log.warn(
          `Bazarr language rules unavailable: ${err instanceof Error ? err.name : 'error'}`
        )
        return NO_BAZARR_RULES
      }
    }

    const snapshot = this.cache
    if (!snapshot?.languages) return NO_BAZARR_RULES
    const key = JSON.stringify(config.pathMappings)
    if (snapshot.compiledRules?.key !== key) {
      snapshot.compiledRules = { key, rules: buildRules(snapshot, config.pathMappings) }
    }
    return snapshot.compiledRules.rules
  }

  /** `null` = Bazarr does not know the work, or its rules are unavailable. */
  async ruleFor(
    path: string,
    config: IntegrationConfig,
    opts?: BazarrRulesOptions
  ): Promise<BazarrItemRule | null> {
    return (await this.rules(config, opts)).ruleFor(path)
  }

  async resolvePaths(
    paths: readonly string[],
    config: IntegrationConfig,
    signal?: AbortSignal
  ): Promise<BazarrScanTarget[]> {
    const nonEmpty = [...new Set(paths.filter((p) => p.length > 0))]
    if (!config.enabled || !config.url.trim() || nonEmpty.length === 0) {
      if (!config.enabled || !config.url.trim()) this.cache = null
      return []
    }

    if (this.cache && this.cache.url !== config.url) {
      this.cache = null
    }

    let loadedFresh = false
    if (!this.cache) {
      await this.reload(config.url, signal)
      loadedFresh = true
    }

    // A concurrent invalidate() may have cleared the cache while awaiting.
    if (!this.cache) return []
    const firstPass = resolveBazarrTargets(nonEmpty, this.cache.data, config.pathMappings)
    if (firstPass.unmatched.length === 0 || loadedFresh) {
      return firstPass.targets
    }

    // Cache-miss reloads are rate-limited: stray jobs outside Bazarr's libraries must not refetch
    // the full lists every time.
    if (this.now() - this.cache.loadedAt < BAZARR_MISS_RELOAD_COOLDOWN_MS) {
      return firstPass.targets
    }

    await this.reload(config.url, signal)
    if (!this.cache) return firstPass.targets
    const secondPass = resolveBazarrTargets(
      firstPass.unmatched,
      this.cache.data,
      config.pathMappings
    )

    const merged = new Map<string, BazarrScanTarget>()
    for (const target of [...firstPass.targets, ...secondPass.targets]) {
      merged.set(`${target.kind}:${target.id}`, target)
    }
    return [...merged.values()]
  }

  /** Concurrent callers share one in-flight fetch (single-flight). */
  private reload(url: string, signal?: AbortSignal, withRules = false): Promise<void> {
    const flying = this.inFlightReload
    if (flying && flying.url === url && (flying.withRules || !withRules)) return flying.promise
    const keptCache = this.cache?.url === url ? this.cache : null
    const kept = keptCache?.languages
    const promise = (async () => {
      // Lists are required (post-job scans depend on them); the language rules are best-effort so
      // a denied or older Bazarr never breaks scanning.
      const [series, movies, languages] = await Promise.all([
        this.client.listSeries(signal),
        this.client.listMovies(signal),
        withRules ? this.readLanguages(signal) : Promise.resolve(kept)
      ])
      this.cache = {
        url,
        data: { series, movies },
        languages,
        languagesAt: withRules ? this.now() : keptCache?.languagesAt,
        loadedAt: this.now(),
        compiledRules: null
      }
      this.lastFailure = null
    })()
    const entry = { url, withRules, promise }
    this.inFlightReload = entry
    const clear = (): void => {
      if (this.inFlightReload === entry) this.inFlightReload = null
    }
    promise.then(clear, clear)
    return promise
  }

  private async readLanguages(signal?: AbortSignal): Promise<BazarrLanguages | null> {
    try {
      const [equivalences, profiles] = await Promise.all([
        this.client.readLanguageEquivalences(signal),
        this.client.listLanguageProfiles(signal)
      ])
      return { equivalences, profiles: new Map(profiles.map((p) => [p.id, p])) }
    } catch (err) {
      if (signal?.aborted) throw err
      this.log.warn(
        `Bazarr language rules could not be read: ${err instanceof Error ? err.name : 'error'}`
      )
      return null
    }
  }
}
