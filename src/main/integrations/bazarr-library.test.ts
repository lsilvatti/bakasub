import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import type { IntegrationConfig } from '../../shared/ipc-contract'
import {
  BAZARR_MISS_RELOAD_COOLDOWN_MS,
  BAZARR_RULES_TTL_MS,
  BazarrLibraryIndex,
  NO_BAZARR_RULES,
  resolveBazarrTargets,
  type BazarrLibraryClient
} from './bazarr-library'
import { BazarrError } from './bazarr-client'

const noLanguageRules = {
  readLanguageEquivalences: vi.fn(async () => []),
  listLanguageProfiles: vi.fn(async () => [])
}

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
        series: [{ sonarrSeriesId: 42, path: '/tv/Frieren', profileId: null }],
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
        movies: [{ radarrId: 101, path: '/movies/Akira (1988)/Akira (1988).mkv', profileId: null }]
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
          { radarrId: 1, path: '/movies/FilmA.mkv', profileId: null },
          { radarrId: 2, path: '/movies/FilmB.mkv', profileId: null }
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
        series: [{ sonarrSeriesId: 7, path: '/tv/Spy x Family', profileId: null }],
        movies: [
          { radarrId: 88, path: '/movies/Spirited Away (2001)/Spirited Away.mkv', profileId: null }
        ]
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
        { radarrId: 1, path: '/movies/flat/Alpha (2020).mkv', profileId: null },
        { radarrId: 2, path: '/movies/flat/Beta (2021).mkv', profileId: null }
      ]
    }
    const r = resolveBazarrTargets(['/movies/flat/Gamma (2022).pt-BR.srt'], data, [])
    expect(r.targets).toEqual([])
    expect(r.unmatched).toEqual(['/movies/flat/Gamma (2022).pt-BR.srt'])
  })
})

describe('BazarrLibraryIndex', () => {
  it('caches lists in memory, reloads once on a cache miss, and ignores files still outside libraries', async () => {
    let seriesList = [{ sonarrSeriesId: 10, path: '/tv/Existing Show', profileId: null }]
    const moviesList = [
      { radarrId: 20, path: '/movies/Existing Movie/Existing Movie.mkv', profileId: null }
    ]

    const listSeries = vi.fn(async () => seriesList)
    const listMovies = vi.fn(async () => moviesList)
    const client: BazarrLibraryClient = { listSeries, listMovies, ...noLanguageRules }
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
    seriesList = [...seriesList, { sonarrSeriesId: 11, path: '/tv/New Show', profileId: null }]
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
      const listSeries = vi.fn(async () => [{ sonarrSeriesId: 1, path: '/tv/A', profileId: null }])
      const listMovies = vi.fn(async () => [])
      const index = new BazarrLibraryIndex({ listSeries, listMovies, ...noLanguageRules })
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
      return [{ sonarrSeriesId: 1, path: '/tv/A', profileId: null }]
    })
    const listMovies = vi.fn(async () => [])
    const index = new BazarrLibraryIndex({ listSeries, listMovies, ...noLanguageRules })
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
    const listSeries = vi.fn(async () => [{ sonarrSeriesId: 5, path: '/tv/Show', profileId: null }])
    const listMovies = vi.fn(async () => [])
    const index = new BazarrLibraryIndex({ listSeries, listMovies, ...noLanguageRules })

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

describe('BazarrLibraryIndex.rules', () => {
  const fixtures = JSON.parse(
    readFileSync(join(__dirname, '__fixtures__', 'bazarr-v1.6.json'), 'utf8')
  ) as {
    series: { data: Array<{ sonarrSeriesId: number; path: string; profileId: number | null }> }
    movies: { data: Array<{ radarrId: number; path: string; profileId: number | null }> }
  }
  const equivalences = [{ from: 'pt', to: 'pt-BR' }]
  const profiles = [
    { id: 1, name: 'Brasil', languages: ['pt-BR'] },
    { id: 2, name: 'Anime', languages: ['pt', 'en'] },
    { id: 3, name: 'Somente forçadas', languages: [] }
  ]
  const config = makeConfig({
    pathMappings: [
      { from: '/tv', to: '/media/tv' },
      { from: '/movies', to: '/media/movies' }
    ]
  })

  function makeIndex(overrides: Partial<BazarrLibraryClient> = {}): {
    index: BazarrLibraryIndex
    client: BazarrLibraryClient
    log: { warn: ReturnType<typeof vi.fn> }
    advance: (ms: number) => number
  } {
    const client = {
      listSeries: vi.fn(async () =>
        fixtures.series.data.map((s) => ({
          sonarrSeriesId: s.sonarrSeriesId,
          path: s.path,
          profileId: s.profileId
        }))
      ),
      listMovies: vi.fn(async () =>
        fixtures.movies.data.map((m) => ({
          radarrId: m.radarrId,
          path: m.path,
          profileId: m.profileId
        }))
      ),
      readLanguageEquivalences: vi.fn(async () => equivalences),
      listLanguageProfiles: vi.fn(async () => profiles),
      ...overrides
    } satisfies BazarrLibraryClient
    let clock = 5_000_000
    const log = { warn: vi.fn() }
    const index = new BazarrLibraryIndex(client, () => clock, log)
    return { index, client, log, advance: (ms: number) => (clock += ms) }
  }

  it('answers ruleFor per path from one load: profile languages, no profile, unknown work', async () => {
    const { index, client } = makeIndex()
    const rules = await index.rules(config)

    expect(rules.available).toBe(true)
    expect(rules.equivalences).toEqual(equivalences)

    // Series folder and any file below it share the series rule.
    const anime = { wanted: true, languages: ['pt', 'en'] }
    expect(rules.ruleFor('/media/tv/Sousou no Frieren')).toEqual(anime)
    expect(rules.ruleFor('/media/tv/Sousou no Frieren/Season 01/S01E01.mkv')).toEqual(anime)
    // Movie by file, by sibling subtitle and by its own folder.
    const brasil = { wanted: true, languages: ['pt-BR'] }
    expect(rules.ruleFor('/media/movies/Akira (1988)/Akira (1988).mkv')).toEqual(brasil)
    expect(rules.ruleFor('/media/movies/Akira (1988)/Akira (1988).en.srt')).toEqual(brasil)
    expect(rules.ruleFor('/media/movies/Akira (1988)')).toEqual(brasil)
    // No profile (null) = not wanted.
    const none = { wanted: false, languages: [] }
    expect(rules.ruleFor('/media/tv/Serie Sem Perfil/S01E01.mkv')).toEqual(none)
    expect(rules.ruleFor('/media/movies/Cidade de Deus (2002)/Cidade de Deus (2002).mkv')).toEqual(
      none
    )
    // Profile with only forced entries: nothing countable = not wanted.
    expect(
      rules.ruleFor('/media/movies/Somente Forcadas (2010)/Somente Forcadas (2010).mkv')
    ).toEqual(none)
    // Profile id Bazarr's list does not know, and works Bazarr does not know: no rule.
    expect(rules.ruleFor('/media/tv/Perfil Removido/S01E01.mkv')).toBeNull()
    expect(rules.ruleFor('/media/tv/Outra Serie/S01E01.mkv')).toBeNull()
    expect(rules.ruleFor('/elsewhere/file.mkv')).toBeNull()

    // 1 GET per endpoint for the whole list, none per ruleFor call.
    for (const fn of Object.values(client)) expect(fn).toHaveBeenCalledTimes(1)
    expect(await index.rules(config)).toBe(rules)
    expect(client.listSeries).toHaveBeenCalledTimes(1)
  })

  it('returns a fresh copy of the languages so callers cannot corrupt the cache', async () => {
    const { index } = makeIndex()
    const rules = await index.rules(config)
    rules.ruleFor('/media/tv/Sousou no Frieren')!.languages.push('xx')
    expect(rules.ruleFor('/media/tv/Sousou no Frieren')!.languages).toEqual(['pt', 'en'])
  })

  it('ruleFor on the index resolves through the same cached load', async () => {
    const { index, client } = makeIndex()
    expect(await index.ruleFor('/media/tv/Sousou no Frieren/S01E01.mkv', config)).toEqual({
      wanted: true,
      languages: ['pt', 'en']
    })
    expect(await index.ruleFor('/media/tv/Serie Sem Perfil', config)).toEqual({
      wanted: false,
      languages: []
    })
    expect(client.listSeries).toHaveBeenCalledTimes(1)
  })

  it('refresh re-reads everything once (single-flight); without it the cache is kept', async () => {
    const { index, client } = makeIndex()
    await index.rules(config)
    await Promise.all([
      index.rules(config, { refresh: true }),
      index.rules(config, { refresh: true })
    ])
    expect(client.listSeries).toHaveBeenCalledTimes(2)
    expect(client.readLanguageEquivalences).toHaveBeenCalledTimes(2)
    expect(client.listLanguageProfiles).toHaveBeenCalledTimes(2)
  })

  it('re-reads the rules once they are older than 6 h, on the next list load', async () => {
    const { index, client, advance } = makeIndex()
    await index.rules(config)
    advance(BAZARR_RULES_TTL_MS - 1)
    await index.rules(config)
    expect(client.listLanguageProfiles).toHaveBeenCalledTimes(1)

    advance(1)
    await index.rules(config)
    expect(client.listLanguageProfiles).toHaveBeenCalledTimes(2)
    expect(client.readLanguageEquivalences).toHaveBeenCalledTimes(2)

    // A post-job reload in between does not restart the clock of rules it did not read.
    advance(BAZARR_RULES_TTL_MS - 1)
    await index.resolvePaths(['/media/tv/unknown/x.srt'], config)
    advance(1)
    await index.rules(config)
    expect(client.listLanguageProfiles).toHaveBeenCalledTimes(3)
  })

  it('does nothing when Bazarr is disabled or has no URL', async () => {
    const { index, client } = makeIndex()
    expect(await index.rules(makeConfig({ enabled: false }))).toBe(NO_BAZARR_RULES)
    expect(await index.rules(makeConfig({ url: ' ' }))).toBe(NO_BAZARR_RULES)
    expect(NO_BAZARR_RULES.ruleFor('/media/tv/anything')).toBeNull()
    expect(client.listSeries).not.toHaveBeenCalled()
  })

  it.each(['UNAUTHORIZED', 'UNREACHABLE'] as const)(
    'Bazarr %s: returns "no rules", logs without the key and does not retry before the cooldown',
    async (code) => {
      const key = 'bazarr_secret_key_9988'
      const failing = vi.fn(async () => {
        throw new BazarrError(code, 'Bazarr request failed', { status: 401 })
      })
      const { index, client, log, advance } = makeIndex({ listSeries: failing })

      expect(await index.rules(config)).toBe(NO_BAZARR_RULES)
      expect(await index.rules(config)).toBe(NO_BAZARR_RULES)
      expect(failing).toHaveBeenCalledTimes(1)
      expect(client.listMovies).toHaveBeenCalledTimes(1)
      expect(JSON.stringify(log.warn.mock.calls)).not.toContain(key)
      expect(log.warn).toHaveBeenCalledTimes(1)

      // The user's Refresh always tries again; so does the next load after the cooldown.
      await index.rules(config, { refresh: true })
      expect(failing).toHaveBeenCalledTimes(2)
      advance(BAZARR_MISS_RELOAD_COOLDOWN_MS)
      await index.rules(config)
      expect(failing).toHaveBeenCalledTimes(3)
    }
  )

  it('unreadable equivalences/profiles: no rules, but the lists still serve post-job scans', async () => {
    const { index, client, log } = makeIndex({
      readLanguageEquivalences: vi.fn(async () => {
        throw new BazarrError('UNAUTHORIZED', 'denied', { status: 403 })
      })
    })
    expect(await index.rules(config)).toBe(NO_BAZARR_RULES)
    expect(log.warn).toHaveBeenCalledTimes(1)
    expect(await index.resolvePaths(['/media/tv/Sousou no Frieren/S01E01.srt'], config)).toEqual([
      { kind: 'series', id: 12 }
    ])
    expect(client.listSeries).toHaveBeenCalledTimes(1)
  })

  it('post-job reloads never fetch the rules and keep the ones already read', async () => {
    const { index, client, advance } = makeIndex()
    const rules = await index.rules(config)
    advance(BAZARR_MISS_RELOAD_COOLDOWN_MS)
    // Unknown path forces the post-job miss reload.
    await index.resolvePaths(['/media/tv/Brand New/S01E01.srt'], config)
    expect(client.listSeries).toHaveBeenCalledTimes(2)
    expect(client.readLanguageEquivalences).toHaveBeenCalledTimes(1)
    expect(client.listLanguageProfiles).toHaveBeenCalledTimes(1)
    const again = await index.rules(config)
    expect(again.available).toBe(true)
    expect(again.ruleFor('/media/tv/Sousou no Frieren')).toEqual(
      rules.ruleFor('/media/tv/Sousou no Frieren')
    )
    expect(client.readLanguageEquivalences).toHaveBeenCalledTimes(1)
  })

  it('the first rules() after a post-job-only load reads the rules once', async () => {
    const { index, client } = makeIndex()
    await index.resolvePaths(['/media/tv/Sousou no Frieren/S01E01.srt'], config)
    expect(client.readLanguageEquivalences).not.toHaveBeenCalled()
    expect((await index.rules(config)).available).toBe(true)
    expect(client.readLanguageEquivalences).toHaveBeenCalledTimes(1)
    expect(client.listSeries).toHaveBeenCalledTimes(2)
  })

  it('applies new path mappings without another request, and invalidate() drops the cache', async () => {
    const { index, client } = makeIndex()
    await index.rules(config)
    const remapped = await index.rules({
      ...config,
      pathMappings: [{ from: '/tv', to: '/data/tv' }]
    })
    expect(remapped.ruleFor('/data/tv/Sousou no Frieren/S01E01.mkv')).toEqual({
      wanted: true,
      languages: ['pt', 'en']
    })
    expect(remapped.ruleFor('/media/tv/Sousou no Frieren/S01E01.mkv')).toBeNull()
    expect(client.listSeries).toHaveBeenCalledTimes(1)

    index.invalidate()
    await index.rules(config)
    expect(client.listSeries).toHaveBeenCalledTimes(2)
  })
})
