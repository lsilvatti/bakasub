import { describe, expect, it } from 'vitest'
import type { RadarrLibraryMovieItem, SonarrLibrarySeriesItem } from '@shared/ipc-contract'
import { filterAndSortMovies } from './movies-list'
import { filterAndSortSeries } from './series-list'

const opts = (sortDir: 'asc' | 'desc'): Parameters<typeof filterAndSortSeries>[1] => ({
  search: '',
  onlyIncomplete: false,
  sortBy: 'coverage' as const,
  sortDir,
  locale: 'en'
})

const series = (
  title: string,
  coverage: SonarrLibrarySeriesItem['coverage']
): SonarrLibrarySeriesItem =>
  ({ title, year: 2020, added: null, coverage }) as SonarrLibrarySeriesItem

const ready = (covered: number, total: number): SonarrLibrarySeriesItem['coverage'] => ({
  state: 'ready',
  covered,
  total,
  missingFiles: 0,
  warningsCount: 0
})

describe('coverage sort', () => {
  it('places "Not wanted" series after complete ones in both directions', () => {
    const items = [
      series('A', { state: 'not_wanted' }),
      series('B', ready(2, 2)),
      series('C', ready(0, 2))
    ]
    expect(filterAndSortSeries(items, opts('asc')).map((i) => i.title)).toEqual(['C', 'B', 'A'])
    expect(filterAndSortSeries(items, opts('desc')).map((i) => i.title)).toEqual(['B', 'C', 'A'])
  })

  it('places "Not wanted" movies after movies with subtitle', () => {
    const movie = (
      title: string,
      coverage: RadarrLibraryMovieItem['coverage']
    ): RadarrLibraryMovieItem =>
      ({ title, year: 2020, added: null, coverage }) as RadarrLibraryMovieItem
    const base = { fileMissing: false, subtitles: [], warnings: [] }
    const items = [
      movie('A', { state: 'not_wanted', ...base }),
      movie('B', { state: 'ready', covered: true, ...base }),
      movie('C', { state: 'ready', covered: false, ...base })
    ]
    expect(filterAndSortMovies(items, opts('asc')).map((i) => i.title)).toEqual(['C', 'B', 'A'])
  })
})
