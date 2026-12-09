import { describe, expect, it } from 'vitest'
import type { SonarrEpisodeItem } from '@shared/ipc-contract'
import {
  computeEpisodeVirtualWindow,
  formatEpisodeCode,
  getSeasonSelectionState,
  groupEpisodesBySeason,
  matchesLibraryTargetLanguage,
  toggleSeasonSelection
} from './series-detail'

function episode(
  over: Partial<SonarrEpisodeItem> & { id: number; seasonNumber: number; episodeNumber: number }
): SonarrEpisodeItem {
  return {
    seriesId: 1,
    episodeFileId: over.id * 10,
    title: `Episode ${over.episodeNumber}`,
    airDate: null,
    overview: null,
    path: `/media/Show/Season ${over.seasonNumber}/S${over.seasonNumber}E${over.episodeNumber}.mkv`,
    audioLanguage: 'ja',
    fileMissing: false,
    warnings: [],
    subtitles: [],
    covered: false,
    ...over
  }
}

describe('series-detail helpers', () => {
  it('matches target language across canonical and base tags while separating different regions', () => {
    expect(matchesLibraryTargetLanguage('pt-BR', 'pt-BR')).toBe(true)
    expect(matchesLibraryTargetLanguage('pt_br', 'PT-BR')).toBe(true)
    expect(matchesLibraryTargetLanguage('pt', 'pt-BR')).toBe(true)
    expect(matchesLibraryTargetLanguage('pt-PT', 'pt-BR')).toBe(false)
    expect(matchesLibraryTargetLanguage(null, 'pt-BR')).toBe(false)
  })

  it('formats episode codes with zero padding', () => {
    expect(formatEpisodeCode(1, 3)).toBe('S01E03')
    expect(formatEpisodeCode(12, 105)).toBe('S12E105')
  })

  it('groups episodes by season with specials last and calculates counts', () => {
    const groups = groupEpisodesBySeason([
      episode({ id: 1, seasonNumber: 0, episodeNumber: 1, covered: true }),
      episode({ id: 2, seasonNumber: 2, episodeNumber: 2 }),
      episode({ id: 3, seasonNumber: 1, episodeNumber: 2, fileMissing: true }),
      episode({ id: 4, seasonNumber: 1, episodeNumber: 1, covered: true })
    ])

    expect(groups.map((g) => g.seasonNumber)).toEqual([2, 1, 0])
    expect(groups[1].episodes.map((e) => e.episodeNumber)).toEqual([1, 2])
    expect(groups[1].coveredCount).toBe(1)
    expect(groups[1].totalCount).toBe(2)
    expect(groups[1].selectableCount).toBe(1)
    expect(groups[1].missingCount).toBe(1)
  })

  it('keeps specials and other non-regular seasons after the oldest regular season', () => {
    const groups = groupEpisodesBySeason([
      episode({ id: 1, seasonNumber: 0, episodeNumber: 1 }),
      episode({ id: 2, seasonNumber: 1, episodeNumber: 1 }),
      episode({ id: 3, seasonNumber: -1, episodeNumber: 1 }),
      episode({ id: 4, seasonNumber: 3, episodeNumber: 1 }),
      episode({ id: 5, seasonNumber: 2, episodeNumber: 1 })
    ])

    expect(groups.map((g) => g.seasonNumber)).toEqual([3, 2, 1, 0, -1])
  })

  it('toggles season selection excluding missing files and tracks indeterminate state', () => {
    const eps = [
      episode({ id: 1, seasonNumber: 1, episodeNumber: 1 }),
      episode({ id: 2, seasonNumber: 1, episodeNumber: 2, fileMissing: true }),
      episode({ id: 3, seasonNumber: 1, episodeNumber: 3 })
    ]

    expect(getSeasonSelectionState(eps, new Set())).toMatchObject({
      checked: false,
      disabled: false,
      selectableIds: [1, 3]
    })

    const selected = toggleSeasonSelection(new Set([99]), eps)
    expect([...selected].sort()).toEqual([1, 3, 99])
    expect(getSeasonSelectionState(eps, selected).checked).toBe(true)

    const partial = new Set([1])
    expect(getSeasonSelectionState(eps, partial).checked).toBe('indeterminate')

    const deselected = toggleSeasonSelection(selected, eps)
    expect([...deselected]).toEqual([99])

    const allMissing = [episode({ id: 10, seasonNumber: 2, episodeNumber: 1, fileMissing: true })]
    expect(getSeasonSelectionState(allMissing, new Set()).disabled).toBe(true)
  })

  it('computes virtual window slice and spacer heights', () => {
    const win = computeEpisodeVirtualWindow({
      total: 500,
      scrollTop: 6400,
      viewportHeight: 640,
      listOffsetTop: 0,
      rowHeight: 64,
      overscan: 5
    })
    expect(win.startIdx).toBe(95)
    expect(win.endIdx).toBe(115)
    expect(win.topSpacerPx).toBe(95 * 64)
    expect(win.bottomSpacerPx).toBe((500 - 115) * 64)
  })
})
