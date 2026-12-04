import { inspectMappingPath, type ParsedMappingPath } from '../../shared/integration-validation'
import type { IntegrationConfig, PathMapping } from '../../shared/ipc-contract'
import type { BazarrClient, BazarrMovie, BazarrSeries } from './bazarr-client'
import { mapPath } from './path-mapping'

export type BazarrScanTarget = { kind: 'series'; id: number } | { kind: 'movie'; id: number }

export interface BazarrLibraryData {
  series: readonly BazarrSeries[]
  movies: readonly BazarrMovie[]
}

export type BazarrLibraryClient = Pick<BazarrClient, 'listSeries' | 'listMovies'>

interface CompiledSeries {
  id: number
  parsed: ParsedMappingPath
}

interface CompiledMovie {
  id: number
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
    series.push({ id: item.sonarrSeriesId, parsed: inspected.parsed })
  }

  const movies: CompiledMovie[] = []
  for (const item of data.movies) {
    const mapped = mapPath(item.path, pathMappings)
    const inspected = inspectMappingPath(mapped)
    if (!inspected.ok || inspected.parsed.compareSegments.length === 0) continue
    const lastSeg = inspected.parsed.compareSegments[inspected.parsed.compareSegments.length - 1]
    movies.push({
      id: item.radarrId,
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

function matchCompiledOutput(
  outputPath: string,
  library: CompiledLibrary
): BazarrScanTarget | null {
  const inspected = inspectMappingPath(outputPath)
  if (!inspected.ok || inspected.parsed.compareSegments.length === 0) return null
  const output = inspected.parsed

  let bestSeries: CompiledSeries | null = null
  for (const entry of library.series) {
    if (!isStrictlyInsideFolder(output, entry.parsed)) continue
    if (
      !bestSeries ||
      entry.parsed.compareSegments.length > bestSeries.parsed.compareSegments.length
    ) {
      bestSeries = entry
    }
  }

  const sameDirMovies = library.movies.filter((entry) => isSameParentFolder(output, entry.parsed))
  let bestMovie: CompiledMovie | null = null
  if (sameDirMovies.length === 1) {
    bestMovie = sameDirMovies[0]
  } else if (sameDirMovies.length > 1) {
    const outFile = output.compareSegments[output.compareSegments.length - 1]
    const outStem = fileStem(outFile)
    bestMovie =
      sameDirMovies.find(
        (m) =>
          outFile === m.parsed.compareSegments[m.parsed.compareSegments.length - 1] ||
          outFile.startsWith(`${m.stem}.`) ||
          outStem === m.stem
      ) ?? sameDirMovies[0]
  }

  if (bestSeries && bestMovie) {
    const movieDirDepth = bestMovie.parsed.compareSegments.length - 1
    return movieDirDepth >= bestSeries.parsed.compareSegments.length
      ? { kind: 'movie', id: bestMovie.id }
      : { kind: 'series', id: bestSeries.id }
  }
  if (bestMovie) return { kind: 'movie', id: bestMovie.id }
  if (bestSeries) return { kind: 'series', id: bestSeries.id }
  return null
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

/**
 * In-memory index of Bazarr series and movies used to resolve BakaSub output paths
 * to `sonarrSeriesId` or `radarrId`. On any cache miss, reloads the lists at most once
 * per resolution pass and ignores paths that remain outside Bazarr's libraries.
 */
export class BazarrLibraryIndex {
  private cache: { url: string; data: BazarrLibraryData } | null = null

  constructor(private readonly client: BazarrLibraryClient) {}

  invalidate(): void {
    this.cache = null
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

    const firstPass = resolveBazarrTargets(nonEmpty, this.cache!.data, config.pathMappings)
    if (firstPass.unmatched.length === 0 || loadedFresh) {
      return firstPass.targets
    }

    await this.reload(config.url, signal)
    const secondPass = resolveBazarrTargets(
      firstPass.unmatched,
      this.cache!.data,
      config.pathMappings
    )

    const merged = new Map<string, BazarrScanTarget>()
    for (const target of [...firstPass.targets, ...secondPass.targets]) {
      merged.set(`${target.kind}:${target.id}`, target)
    }
    return [...merged.values()]
  }

  private async reload(url: string, signal?: AbortSignal): Promise<void> {
    const [series, movies] = await Promise.all([
      this.client.listSeries(signal),
      this.client.listMovies(signal)
    ])
    this.cache = { url, data: { series, movies } }
  }
}
