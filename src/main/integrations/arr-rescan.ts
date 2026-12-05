import { inspectMappingPath, type ParsedMappingPath } from '../../shared/integration-validation'
import type { RadarrMovie } from './radarr-client'
import type { SonarrSeries } from './sonarr-client'

function isStrictlyInsideFolder(output: ParsedMappingPath, folder: ParsedMappingPath): boolean {
  if (output.rootKey !== folder.rootKey) return false
  if (output.compareSegments.length <= folder.compareSegments.length) return false
  for (let i = 0; i < folder.compareSegments.length; i++) {
    if (output.compareSegments[i] !== folder.compareSegments[i]) return false
  }
  return true
}

function fileStem(segment: string): string {
  const dot = segment.lastIndexOf('.')
  return dot > 0 ? segment.slice(0, dot) : segment
}

interface CompiledFolderEntry<T> {
  item: T
  folder: ParsedMappingPath
}

function compileFolders<T extends { path: string }>(items: readonly T[]): CompiledFolderEntry<T>[] {
  const compiled: CompiledFolderEntry<T>[] = []
  for (const item of items) {
    const inspected = inspectMappingPath(item.path)
    if (!inspected.ok) continue
    compiled.push({ item, folder: inspected.parsed })
  }
  return compiled
}

function findDeepestContainingEntries<T>(
  output: ParsedMappingPath,
  entries: readonly CompiledFolderEntry<T>[]
): CompiledFolderEntry<T>[] {
  let bestDepth = -1
  let matches: CompiledFolderEntry<T>[] = []

  for (const entry of entries) {
    if (!isStrictlyInsideFolder(output, entry.folder)) continue
    const depth = entry.folder.compareSegments.length
    if (depth > bestDepth) {
      bestDepth = depth
      matches = [entry]
    } else if (depth === bestDepth) {
      matches.push(entry)
    }
  }

  return matches
}

function disambiguateRadarrMovies(
  output: ParsedMappingPath,
  candidates: readonly CompiledFolderEntry<Pick<RadarrMovie, 'id' | 'path' | 'filePath'>>[]
): number | null {
  if (candidates.length === 0) return null
  if (candidates.length === 1) return candidates[0].item.id

  const outFile = output.compareSegments[output.compareSegments.length - 1]
  const outStem = fileStem(outFile)

  for (const candidate of candidates) {
    const filePath = candidate.item.filePath
    if (!filePath) continue
    const parsedFile = inspectMappingPath(filePath)
    if (!parsedFile.ok || parsedFile.parsed.compareSegments.length === 0) continue
    const movieFile =
      parsedFile.parsed.compareSegments[parsedFile.parsed.compareSegments.length - 1]
    const movieStem = fileStem(movieFile)
    if (outFile === movieFile || outFile.startsWith(`${movieStem}.`) || outStem === movieStem) {
      return candidate.item.id
    }
  }

  return null
}

function resolveUniqueIds<T extends { id: number; path: string }>(
  outputPaths: readonly string[],
  items: readonly T[],
  pickId: (
    output: ParsedMappingPath,
    candidates: readonly CompiledFolderEntry<T>[]
  ) => number | null
): number[] {
  if (outputPaths.length === 0 || items.length === 0) return []
  const compiled = compileFolders(items)
  if (compiled.length === 0) return []

  const ids = new Set<number>()
  for (const outputPath of outputPaths) {
    const inspected = inspectMappingPath(outputPath)
    if (!inspected.ok || inspected.parsed.compareSegments.length === 0) continue
    const candidates = findDeepestContainingEntries(inspected.parsed, compiled)
    const matchedId = pickId(inspected.parsed, candidates)
    if (matchedId !== null) ids.add(matchedId)
  }
  return [...ids]
}

/**
 * Matches BakaSub output paths against Sonarr series whose mapped `path` folder
 * strictly contains the output file, returning deduplicated `seriesId`s.
 */
export function resolveSonarrSeriesIds(
  outputPaths: readonly string[],
  series: readonly Pick<SonarrSeries, 'id' | 'path'>[]
): number[] {
  return resolveUniqueIds(outputPaths, series, (_output, candidates) =>
    candidates.length > 0 ? candidates[0].item.id : null
  )
}

/**
 * Matches BakaSub output paths against Radarr movies whose mapped `path` folder
 * strictly contains the output file, disambiguating flat multi-movie folders by
 * `filePath` stem and returning deduplicated `movieId`s.
 */
export function resolveRadarrMovieIds(
  outputPaths: readonly string[],
  movies: readonly Pick<RadarrMovie, 'id' | 'path' | 'filePath'>[]
): number[] {
  return resolveUniqueIds(outputPaths, movies, disambiguateRadarrMovies)
}
