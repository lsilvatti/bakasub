export type LibrarySortField = 'title' | 'added' | 'year' | 'coverage'
export type SortDirection = 'asc' | 'desc'

export interface LibraryFilterOptions {
  search: string
  onlyIncomplete: boolean
  sortBy: LibrarySortField
  sortDir: SortDirection
  locale: string
}

/**
 * Matches subtitle language against target language using the same subtag rule as the backend:
 * exact canonical match (case-insensitive) or primary subtag match when at least one side omits a
 * region/script (`pt` matches `pt-BR`, while `pt-PT` does not match `pt-BR`).
 */
export function matchesLibraryTargetLanguage(
  subtitleLang: string | null | undefined,
  targetLang: string | null | undefined
): boolean {
  if (!subtitleLang || !targetLang) return false
  const sub = subtitleLang.trim().replaceAll('_', '-').toLowerCase()
  const target = targetLang.trim().replaceAll('_', '-').toLowerCase()
  if (!sub || !target) return false
  if (sub === target) return true

  const subParts = sub.split('-')
  const targetParts = target.split('-')
  if (subParts.length === 1 || targetParts.length === 1) {
    return subParts[0] === targetParts[0]
  }
  return false
}

export function countIncompleteItems<T>(
  items: readonly T[],
  isIncomplete: (item: T) => boolean
): number {
  let count = 0
  for (const item of items) {
    if (isIncomplete(item)) count++
  }
  return count
}

function addedTimestamp(added: string | null): number {
  if (!added) return 0
  const parsed = Date.parse(added)
  return Number.isNaN(parsed) ? 0 : parsed
}

export function filterAndSortLibraryItems<
  T extends { title: string; year: number; added: string | null }
>(
  items: readonly T[],
  opts: LibraryFilterOptions,
  isIncomplete: (item: T) => boolean,
  coverageRank?: (item: T) => number | null
): T[] {
  const query = opts.search.trim().toLocaleLowerCase(opts.locale)
  const filtered = items.filter((item) => {
    if (query && !item.title.toLocaleLowerCase(opts.locale).includes(query)) {
      return false
    }
    if (opts.onlyIncomplete && !isIncomplete(item)) {
      return false
    }
    return true
  })

  const dir = opts.sortDir === 'asc' ? 1 : -1
  filtered.sort((a, b) => {
    if (opts.sortBy === 'title') {
      return a.title.localeCompare(b.title, opts.locale) * dir
    }
    if (opts.sortBy === 'coverage' && coverageRank) {
      // Items without a comparable coverage (not wanted, pending, error, no file) always come last.
      const ra = coverageRank(a)
      const rb = coverageRank(b)
      if (ra === null || rb === null) {
        if (ra !== rb) return ra === null ? 1 : -1
      } else if (ra !== rb) {
        return (ra - rb) * dir
      }
      return a.title.localeCompare(b.title, opts.locale)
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
  items: readonly { targetLang?: string | null }[]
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
