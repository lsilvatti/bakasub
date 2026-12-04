import type { SonarrEpisodeItem } from '@shared/ipc-contract'

export interface SeasonGroup {
  seasonNumber: number
  episodes: SonarrEpisodeItem[]
  coveredCount: number
  totalCount: number
  selectableCount: number
  missingCount: number
}

export interface SeasonSelectionState {
  selectableIds: number[]
  checkedCount: number
  checked: boolean | 'indeterminate'
  disabled: boolean
}

export interface EpisodeVirtualWindow {
  startIdx: number
  endIdx: number
  topSpacerPx: number
  bottomSpacerPx: number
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

export function formatEpisodeCode(seasonNumber: number, episodeNumber: number): string {
  const s = String(Math.max(0, seasonNumber)).padStart(2, '0')
  const e = String(Math.max(0, episodeNumber)).padStart(2, '0')
  return `S${s}E${e}`
}

export function isEpisodeSelectable(ep: Pick<SonarrEpisodeItem, 'fileMissing' | 'path'>): boolean {
  return !ep.fileMissing && ep.path.trim() !== ''
}

/**
 * Groups episodes with files by season. Regular seasons (1..N) sort ascending, followed by
 * Specials (season 0) at the end; episodes inside a season sort by episodeNumber ascending.
 */
export function groupEpisodesBySeason(episodes: readonly SonarrEpisodeItem[]): SeasonGroup[] {
  const map = new Map<number, SonarrEpisodeItem[]>()
  for (const ep of episodes) {
    const list = map.get(ep.seasonNumber)
    if (list) list.push(ep)
    else map.set(ep.seasonNumber, [ep])
  }

  const seasonNumbers = [...map.keys()].sort((a, b) => {
    if (a === 0 && b !== 0) return 1
    if (b === 0 && a !== 0) return -1
    return a - b
  })

  return seasonNumbers.map((seasonNumber) => {
    const eps = [...(map.get(seasonNumber) ?? [])].sort(
      (a, b) => a.episodeNumber - b.episodeNumber || a.id - b.id
    )
    let coveredCount = 0
    let selectableCount = 0
    let missingCount = 0
    for (const ep of eps) {
      if (ep.covered) coveredCount++
      if (ep.fileMissing) missingCount++
      if (isEpisodeSelectable(ep)) selectableCount++
    }
    return {
      seasonNumber,
      episodes: eps,
      coveredCount,
      totalCount: eps.length,
      selectableCount,
      missingCount
    }
  })
}

export function getSeasonSelectionState(
  episodes: readonly SonarrEpisodeItem[],
  selectedIds: ReadonlySet<number>
): SeasonSelectionState {
  const selectableIds: number[] = []
  let checkedCount = 0
  for (const ep of episodes) {
    if (!isEpisodeSelectable(ep)) continue
    selectableIds.push(ep.id)
    if (selectedIds.has(ep.id)) checkedCount++
  }

  if (selectableIds.length === 0) {
    return { selectableIds, checkedCount: 0, checked: false, disabled: true }
  }
  if (checkedCount === 0) {
    return { selectableIds, checkedCount: 0, checked: false, disabled: false }
  }
  if (checkedCount === selectableIds.length) {
    return { selectableIds, checkedCount, checked: true, disabled: false }
  }
  return { selectableIds, checkedCount, checked: 'indeterminate', disabled: false }
}

export function toggleSeasonSelection(
  selectedIds: ReadonlySet<number>,
  episodes: readonly SonarrEpisodeItem[]
): Set<number> {
  const next = new Set(selectedIds)
  const { selectableIds, checkedCount } = getSeasonSelectionState(episodes, selectedIds)
  if (selectableIds.length === 0) return next
  const shouldSelectAll = checkedCount < selectableIds.length
  for (const id of selectableIds) {
    if (shouldSelectAll) next.add(id)
    else next.delete(id)
  }
  return next
}

export function computeEpisodeVirtualWindow(opts: {
  total: number
  scrollTop: number
  viewportHeight: number
  listOffsetTop: number
  rowHeight: number
  overscan: number
}): EpisodeVirtualWindow {
  if (opts.total <= 0) {
    return { startIdx: 0, endIdx: 0, topSpacerPx: 0, bottomSpacerPx: 0 }
  }
  const safeHeight = opts.viewportHeight > 0 ? opts.viewportHeight : 640
  const relTop = Math.max(0, opts.scrollTop - opts.listOffsetTop)
  const relBottom = Math.max(0, opts.scrollTop + safeHeight - opts.listOffsetTop)

  const visStart = Math.max(0, Math.floor(relTop / opts.rowHeight))
  const visEnd = Math.min(opts.total, Math.ceil(relBottom / opts.rowHeight))
  const startIdx = Math.max(0, visStart - opts.overscan)
  const endIdx = Math.min(opts.total, visEnd + opts.overscan)

  return {
    startIdx,
    endIdx,
    topSpacerPx: startIdx * opts.rowHeight,
    bottomSpacerPx: Math.max(0, (opts.total - endIdx) * opts.rowHeight)
  }
}
