import type { SonarrLibrarySeriesItem } from '@shared/ipc-contract'

export type SeriesSortField = 'title' | 'added' | 'year'
export type SortDirection = 'asc' | 'desc'

export interface SeriesFilterOptions {
  search: string
  onlyIncomplete: boolean
  sortBy: SeriesSortField
  sortDir: SortDirection
  locale: string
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

export function countIncompleteSeries(
  items: readonly Pick<SonarrLibrarySeriesItem, 'coverage'>[]
): number {
  let count = 0
  for (const item of items) {
    if (isSeriesIncomplete(item)) count++
  }
  return count
}

function addedTimestamp(added: string | null): number {
  if (!added) return 0
  const parsed = Date.parse(added)
  return Number.isNaN(parsed) ? 0 : parsed
}

export function filterAndSortSeries(
  items: readonly SonarrLibrarySeriesItem[],
  opts: SeriesFilterOptions
): SonarrLibrarySeriesItem[] {
  const query = opts.search.trim().toLocaleLowerCase(opts.locale)
  const filtered = items.filter((item) => {
    if (query && !item.title.toLocaleLowerCase(opts.locale).includes(query)) {
      return false
    }
    if (opts.onlyIncomplete && !isSeriesIncomplete(item)) {
      return false
    }
    return true
  })

  const dir = opts.sortDir === 'asc' ? 1 : -1
  filtered.sort((a, b) => {
    if (opts.sortBy === 'title') {
      return a.title.localeCompare(b.title, opts.locale) * dir
    }
    if (opts.sortBy === 'year') {
      return (a.year - b.year) * dir || a.title.localeCompare(b.title, opts.locale)
    }
    return (
      (addedTimestamp(a.added) - addedTimestamp(b.added)) * dir ||
      a.title.localeCompare(b.title, opts.locale)
    )
  })

  return filtered
}

export function collectTargetLangOptions(opts: {
  favoriteLangs: readonly string[]
  defaultTargetLang: string | null | undefined
  items: readonly Pick<SonarrLibrarySeriesItem, 'targetLang'>[]
}): string[] {
  const seen = new Set<string>()
  const add = (lang: string | null | undefined): void => {
    if (lang && !seen.has(lang)) seen.add(lang)
  }
  for (const lang of opts.favoriteLangs) add(lang)
  add(opts.defaultTargetLang)
  for (const item of opts.items) add(item.targetLang)
  return [...seen]
}

export interface VirtualWindow {
  visStart: number
  visEnd: number
  startIdx: number
  endIdx: number
}

export function computeVirtualWindow(opts: {
  total: number
  scrollTop: number
  viewportHeight: number
  rowHeight: number
  overscan: number
}): VirtualWindow {
  if (opts.total <= 0) {
    return { visStart: 0, visEnd: 0, startIdx: 0, endIdx: 0 }
  }
  const safeHeight = opts.viewportHeight > 0 ? opts.viewportHeight : 600
  const safeScroll = Math.max(0, opts.scrollTop)
  const visStart = Math.max(0, Math.floor(safeScroll / opts.rowHeight))
  const visEnd = Math.min(opts.total, Math.ceil((safeScroll + safeHeight) / opts.rowHeight))
  const startIdx = Math.max(0, visStart - opts.overscan)
  const endIdx = Math.min(opts.total, visEnd + opts.overscan)
  return { visStart, visEnd, startIdx, endIdx }
}
