import type { SonarrLibrarySeriesItem } from '@shared/ipc-contract'
import {
  collectTargetLangOptions,
  computeVirtualWindow,
  countIncompleteItems,
  filterAndSortLibraryItems,
  type LibraryFilterOptions,
  type LibrarySortField,
  type SortDirection,
  type VirtualWindow
} from './library-list'

export { collectTargetLangOptions, computeVirtualWindow }
export type {
  LibrarySortField as SeriesSortField,
  LibraryFilterOptions as SeriesFilterOptions,
  SortDirection,
  VirtualWindow
}

/**
 * Returns `true` only when coverage is computed (`state === 'ready'`), the series has at least
 * one episode with a file (`total > 0`), and not all of them are covered. Pending or errored
 * rows are intentionally excluded until their coverage arrives.
 */
export function isSeriesIncomplete(item: Pick<SonarrLibrarySeriesItem, 'coverage'>): boolean {
  if (item.coverage.state !== 'ready') return false
  return item.coverage.total > 0 && item.coverage.covered < item.coverage.total
}

/** Coverage ratio (0..1) for sorting; `null` when there is nothing comparable (e.g. "Not wanted"). */
export function seriesCoverageRank(item: Pick<SonarrLibrarySeriesItem, 'coverage'>): number | null {
  if (item.coverage.state !== 'ready' || item.coverage.total === 0) return null
  return item.coverage.covered / item.coverage.total
}

export function countIncompleteSeries(
  items: readonly Pick<SonarrLibrarySeriesItem, 'coverage'>[]
): number {
  return countIncompleteItems(items, isSeriesIncomplete)
}

export function filterAndSortSeries(
  items: readonly SonarrLibrarySeriesItem[],
  opts: LibraryFilterOptions
): SonarrLibrarySeriesItem[] {
  return filterAndSortLibraryItems(items, opts, isSeriesIncomplete, seriesCoverageRank)
}
