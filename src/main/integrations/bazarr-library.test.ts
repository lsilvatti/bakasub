import { describe, expect, it, vi } from 'vitest'
import type { IntegrationConfig } from '../../shared/ipc-contract'
import {
  BAZARR_MISS_RELOAD_COOLDOWN_MS,
  BazarrLibraryIndex,
  resolveBazarrTargets,
  type BazarrLibraryClient
} from './bazarr-library'

function makeConfig(overrides: Partial<IntegrationConfig> = {}): IntegrationConfig {
  return {
    enabled: true,
    url: 'http://bazarr.local:6767',
    pathMappings: [],
    ...overrides
  }
}

describe('resolveBazarrTargets', () => {
  it('matches series outputs inside series folders (including season subfolders) and deduplicates', () => {
    const { targets, unmatched } = resolveBazarrTargets(
      [
        '/media/tv/Frieren/Season 01/Frieren - S01E01.pt-BR.srt',
        '/media/tv/Frieren/Season 01/Frieren - S01E02.pt-BR.srt',
        '/media/tv/Frieren/Season 02/Frieren - S02E01.mkv',
        '/media/tv/Frieren 2/Season 01/ep01.srt'
      ],
      {
        series: [{ sonarrSeriesId: 42, path: '/tv/Frieren' }],
        movies: []
      },
      [{ from: '/tv', to: '/media/tv' }]
    )

    expect(targets).toEqual([{ kind: 'series', id: 42 }])
    expect(unmatched).toEqual(['/media/tv/Frieren 2/Season 01/ep01.srt'])
  })

  it('matches movie outputs in the same folder as the movie file and ignores nested/other folders', () => {
    const { targets, unmatched } = resolveBazarrTargets(
      [
        '/media/movies/Akira (1988)/Akira (1988).pt-BR.srt',
        '/media/movies/Akira (1988)/Akira (1988).mkv',
        '/media/movies/Akira (1988)/Extras/trailer.srt',
        '/media/movies/Other/Other.srt'
      ],
      {
        series: [],
        movies: [{ radarrId: 101, path: '/movies/Akira (1988)/Akira (1988).mkv' }]
      },
      [{ from: '/movies', to: '/media/movies' }]
    )

    expect(targets).toEqual([{ kind: 'movie', id: 101 }])
    expect(unmatched).toEqual([
      '/media/movies/Akira (1988)/Extras/trailer.srt',
      '/media/movies/Other/Other.srt'
    ])
  })

  it('disambiguates multiple movies in the same flat folder by filename stem', () => {
    const { targets } = resolveBazarrTargets(
      ['/media/movies/FilmB.pt-BR.srt'],
      {
        series: [],
        movies: [
          { radarrId: 1, path: '/movies/FilmA.mkv' },
          { radarrId: 2, path: '/movies/FilmB.mkv' }
        ]
      },
      [{ from: '/movies', to: '/media/movies' }]
    )

    expect(targets).toEqual([{ kind: 'movie', id: 2 }])
  })

  it('supports Windows drive and UNC mappings from Bazarr to BakaSub', () => {
    const { targets } = resolveBazarrTargets(
      [
        'D:\\Media\\TV\\Spy x Family\\Season 01\\ep01.pt-BR.srt',
        '\\\\nas\\media\\Movies\\Spirited Away (2001)\\Spirited Away.pt-BR.ass'
      ],
      {
        series: [{ sonarrSeriesId: 7, path: '/tv/Spy x Family' }],
        movies: [{ radarrId: 88, path: '/movies/Spirited Away (2001)/Spirited Away.mkv' }]
      },
      [
        { from: '/tv', to: 'D:\\Media\\TV' },
        { from: '/movies', to: '\\\\nas\\media\\Movies' }
      ]
    )

    expect(targets).toEqual([
      { kind: 'series', id: 7 },
      { kind: 'movie', id: 88 }
    ])
  })
})

describe('flat folder with multiple movies', () => {
  it('returns null (unmatched) when stem disambiguation fails', () => {
    const data = {
      series: [],
      movies: [
        { radarrId: 1, path: '/movies/flat/Alpha (2020).mkv' },
        { radarrId: 2, path: '/movies/flat/Beta (2021).mkv' }
      ]
    }
    const r = resolveBazarrTargets(['/movies/flat/Gamma (2022).pt-BR.srt'], data, [])
    expect(r.targets).toEqual([])
    expect(r.unmatched).toEqual(['/movies/flat/Gamma (2022).pt-BR.srt'])
  })
})

describe('BazarrLibraryIndex', () => {
  it('caches lists in memory, reloads once on a cache miss, and ignores files still outside libraries', async () => {
    let seriesList = [{ sonarrSeriesId: 10, path: '/tv/Existing Show' }]
    const moviesList = [{ radarrId: 20, path: '/movies/Existing Movie/Existing Movie.mkv' }]

    const listSeries = vi.fn(async () => seriesList)
    const listMovies = vi.fn(async () => moviesList)
    const client: BazarrLibraryClient = { listSeries, listMovies }
    let clock = 1_000_000
    const index = new BazarrLibraryIndex(client, () => clock)
    const config = makeConfig({
      pathMappings: [
        { from: '/tv', to: '/media/tv' },
        { from: '/movies', to: '/media/movies' }
      ]
    })

    // First call populates cache (1 GET each).
    expect(await index.resolvePaths(['/media/tv/Existing Show/ep01.pt-BR.srt'], config)).toEqual([
      { kind: 'series', id: 10 }
    ])
    expect(listSeries).toHaveBeenCalledTimes(1)
    expect(listMovies).toHaveBeenCalledTimes(1)

    // Second call hits warm cache (0 extra GETs).
    expect(
      await index.resolvePaths(['/media/movies/Existing Movie/Existing Movie.pt-BR.srt'], config)
    ).toEqual([{ kind: 'movie', id: 20 }])
    expect(listSeries).toHaveBeenCalledTimes(1)
    expect(listMovies).toHaveBeenCalledTimes(1)

    clock += BAZARR_MISS_RELOAD_COOLDOWN_MS
    // Cache miss triggers ONE reload and resolves newly added series.
    seriesList = [...seriesList, { sonarrSeriesId: 11, path: '/tv/New Show' }]
    expect(
      await index.resolvePaths(
        ['/media/tv/New Show/S01E01.srt', '/media/tv/New Show/S01E02.srt'],
        config
      )
    ).toEqual([{ kind: 'series', id: 11 }])
    expect(listSeries).toHaveBeenCalledTimes(2)
    expect(listMovies).toHaveBeenCalledTimes(2)

    // Still outside, within cooldown -> no refetch.
    expect(await index.resolvePaths(['/downloads/unrelated/video.pt-BR.srt'], config)).toEqual([])
    expect(listSeries).toHaveBeenCalledTimes(2)

    // After cooldown -> exactly one reload, returns [], no loop.
    clock += BAZARR_MISS_RELOAD_COOLDOWN_MS
    expect(await index.resolvePaths(['/downloads/unrelated/video.pt-BR.srt'], config)).toEqual([])
    expect(listSeries).toHaveBeenCalledTimes(3)
    expect(listMovies).toHaveBeenCalledTimes(3)
  })

  it('does not refetch for repeated stray jobs within the cooldown (fake timers)', async () => {
    vi.useFakeTimers()
    try {
      const listSeries = vi.fn(async () => [{ sonarrSeriesId: 1, path: '/tv/A' }])
      const listMovies = vi.fn(async () => [])
      const index = new BazarrLibraryIndex({ listSeries, listMovies })
      const config = makeConfig()
      await index.resolvePaths(['/x/1.srt'], config)
      await index.resolvePaths(['/x/2.srt'], config)
      await index.resolvePaths(['/x/3.srt'], config)
      expect(listSeries).toHaveBeenCalledTimes(1)
      expect(listMovies).toHaveBeenCalledTimes(1)
      vi.advanceTimersByTime(BAZARR_MISS_RELOAD_COOLDOWN_MS)
      await index.resolvePaths(['/x/4.srt'], config)
      expect(listSeries).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('shares one in-flight reload between concurrent calls', async () => {
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const listSeries = vi.fn(async () => {
      await gate
      return [{ sonarrSeriesId: 1, path: '/tv/A' }]
    })
    const listMovies = vi.fn(async () => [])
    const index = new BazarrLibraryIndex({ listSeries, listMovies })
    const config = makeConfig()
    const a = index.resolvePaths(['/tv/A/e1.srt'], config)
    const b = index.resolvePaths(['/tv/A/e2.srt'], config)
    release()
    expect(await a).toEqual([{ kind: 'series', id: 1 }])
    expect(await b).toEqual([{ kind: 'series', id: 1 }])
    expect(listSeries).toHaveBeenCalledTimes(1)
    expect(listMovies).toHaveBeenCalledTimes(1)
  })

  it('clears cache when URL changes or when disabled', async () => {
    const listSeries = vi.fn(async () => [{ sonarrSeriesId: 5, path: '/tv/Show' }])
    const listMovies = vi.fn(async () => [])
    const index = new BazarrLibraryIndex({ listSeries, listMovies })

    await index.resolvePaths(['/tv/Show/ep01.srt'], makeConfig({ url: 'http://a:6767' }))
    expect(listSeries).toHaveBeenCalledTimes(1)

    // Same URL hits cache.
    await index.resolvePaths(['/tv/Show/ep02.srt'], makeConfig({ url: 'http://a:6767' }))
    expect(listSeries).toHaveBeenCalledTimes(1)

    // Different URL invalidates cache and reloads.
    await index.resolvePaths(['/tv/Show/ep02.srt'], makeConfig({ url: 'http://b:6767' }))
    expect(listSeries).toHaveBeenCalledTimes(2)

    // Disabled config clears cache and makes zero calls.
    expect(await index.resolvePaths(['/tv/Show/ep02.srt'], makeConfig({ enabled: false }))).toEqual(
      []
    )
    expect(listSeries).toHaveBeenCalledTimes(2)
  })
})
