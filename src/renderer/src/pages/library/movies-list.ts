import type { LibrarySubtitle, RadarrLibraryMovieItem } from '@shared/ipc-contract'
import {
  countIncompleteItems,
  filterAndSortLibraryItems,
  matchesLibraryTargetLanguage,
  type LibraryFilterOptions
} from './library-list'

/**
 * Returns `true` only when coverage is computed (`state === 'ready'`) and the movie has no
 * non-forced target-language subtitle yet. Pending, no-file, and errored rows are excluded.
 */
export function isMovieIncomplete(item: Pick<RadarrLibraryMovieItem, 'coverage'>): boolean {
  if (item.coverage.state !== 'ready') return false
  return !item.coverage.covered
}

/** 0 = missing, 1 = has subtitle; `null` when there is nothing comparable (e.g. "Not wanted"). */
export function movieCoverageRank(item: Pick<RadarrLibraryMovieItem, 'coverage'>): number | null {
  if (item.coverage.state !== 'ready') return null
  return item.coverage.covered ? 1 : 0
}

export function countIncompleteMovies(
  items: readonly Pick<RadarrLibraryMovieItem, 'coverage'>[]
): number {
  return countIncompleteItems(items, isMovieIncomplete)
}

export function filterAndSortMovies(
  items: readonly RadarrLibraryMovieItem[],
  opts: LibraryFilterOptions
): RadarrLibraryMovieItem[] {
  return filterAndSortLibraryItems(items, opts, isMovieIncomplete, movieCoverageRank)
}

/**
 * Orders movie subtitle tags so non-forced target-language tracks come first, followed by
 * other non-forced tracks, and forced tracks last (preserving relative order within each group).
 */
export function orderMovieSubtitles(
  subtitles: readonly LibrarySubtitle[],
  targetLang: string | null | undefined
): LibrarySubtitle[] {
  if (subtitles.length <= 1) return [...subtitles]

  const rank = (sub: LibrarySubtitle): number => {
    if (sub.forced) return 2
    if (matchesLibraryTargetLanguage(sub.language, targetLang)) return 0
    return 1
  }

  return subtitles
    .map((sub, idx) => ({ sub, idx, tier: rank(sub) }))
    .sort((a, b) => a.tier - b.tier || a.idx - b.idx)
    .map((entry) => entry.sub)
}
