import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  IntegrationConfig,
  LibraryCoverageUpdatedEvent,
  SeriesCoverage
} from '../../shared/ipc-contract'
import { createEventBus } from '../events/event-bus'
import {
  RadarrLibraryService,
  SonarrLibraryService,
  type BazarrRulesProvider,
  type RadarrLibraryClient,
  type SonarrLibraryClient
} from './arr-library'
import type { BazarrMovie, BazarrSeries } from './bazarr-client'
import type { BazarrLanguageEquivalence, BazarrLanguageProfile } from './bazarr-languages'
import { BazarrLibraryIndex, type BazarrLibraryClient } from './bazarr-library'
import type { RadarrMovie } from './radarr-client'
import type { SonarrEpisode, SonarrEpisodeFile, SonarrSeries } from './sonarr-client'

const SONARR_CONFIG: IntegrationConfig = {
  enabled: true,
  url: 'http://sonarr.local',
  pathMappings: []
}
const RADARR_CONFIG: IntegrationConfig = {
  enabled: true,
  url: 'http://radarr.local',
  pathMappings: []
}
const BAZARR_CONFIG: IntegrationConfig = {
  enabled: true,
  url: 'http://bazarr.local',
  pathMappings: []
}

const PT_PT_TO_PT_BR: BazarrLanguageEquivalence = { from: 'pt-PT', to: 'pt-BR' }
const PT_BR_TO_PT_PT: BazarrLanguageEquivalence = { from: 'pt-BR', to: 'pt-PT' }
const WANTS_ENGLISH: BazarrLanguageProfile = { id: 1, name: 'English', languages: ['en'] }

const services: Array<{ dispose: () => void }> = []
afterEach(() => {
  while (services.length > 0) services.pop()!.dispose()
})

/** A real `BazarrLibraryIndex` over a fake Bazarr: the same object the app hands to the services. */
function bazarrRules(o: {
  equivalences?: BazarrLanguageEquivalence[]
  profiles?: BazarrLanguageProfile[]
  series?: BazarrSeries[]
  movies?: BazarrMovie[]
  down?: boolean
  config?: IntegrationConfig
}): {
  provider: BazarrRulesProvider
  client: BazarrLibraryClient & Record<string, ReturnType<typeof vi.fn>>
} {
  const failing = (): Promise<never> => Promise.reject(new Error('bazarr down'))
  const client = {
    listSeries: vi.fn(o.down ? failing : async () => o.series ?? []),
    listMovies: vi.fn(o.down ? failing : async () => o.movies ?? []),
    readLanguageEquivalences: vi.fn(o.down ? failing : async () => o.equivalences ?? []),
    listLanguageProfiles: vi.fn(o.down ? failing : async () => o.profiles ?? [])
  }
  const index = new BazarrLibraryIndex(client as unknown as BazarrLibraryClient, Date.now, {
    warn: () => undefined
  })
  return {
    provider: (opts) => index.rules(o.config ?? BAZARR_CONFIG, opts),
    client: client as never
  }
}

// ---------------------------------------------------------------------------
// Sonarr
// ---------------------------------------------------------------------------

const SERIES: SonarrSeries = {
  id: 7,
  title: 'Show',
  year: 2020,
  tmdbId: null,
  tvdbId: null,
  imdbId: null,
  path: '/tv/Show',
  audioLanguage: null,
  status: 'continuing',
  overview: null,
  added: null,
  tags: [],
  posterUrl: null,
  backdropUrl: null
}

function episodes(count: number): SonarrEpisode[] {
  return Array.from({ length: count }, (_, i) => ({
    id: 100 + i,
    seriesId: 7,
    episodeFileId: 1000 + i,
    seasonNumber: 1,
    episodeNumber: i + 1,
    title: `Ep ${i + 1}`,
    hasFile: true,
    airDate: null,
    overview: null
  }))
}

function episodeFiles(count: number): SonarrEpisodeFile[] {
  return Array.from({ length: count }, (_, i) => ({
    id: 1000 + i,
    seriesId: 7,
    seasonNumber: 1,
    path: `/tv/Show/Show.S01E0${i + 1}.mkv`,
    embeddedSubtitles: [],
    audioLanguage: null
  }))
}

/** Folder listing: every episode has a video; `subs` adds loose subtitle names by episode number. */
function showFolder(count: number, subs: Record<number, string[]> = {}): string[] {
  const out: string[] = []
  for (let i = 1; i <= count; i++) {
    out.push(`Show.S01E0${i}.mkv`)
    for (const lang of subs[i] ?? []) out.push(`Show.S01E0${i}.${lang}.srt`)
  }
  return out
}

function makeSonarr(o: {
  folder: string[]
  episodeCount?: number
  getBazarrRules?: BazarrRulesProvider
  series?: SonarrSeries[]
  events?: ReturnType<typeof createEventBus>
}): {
  service: SonarrLibraryService
  client: SonarrLibraryClient & Record<string, ReturnType<typeof vi.fn>>
} {
  const count = o.episodeCount ?? 1
  const client = {
    listSeries: vi.fn(async () => o.series ?? [SERIES]),
    listEpisodes: vi.fn(async () => episodes(count)),
    listEpisodeFiles: vi.fn(async () => episodeFiles(count)),
    invalidate: vi.fn(),
    invalidateSeries: vi.fn()
  }
  const service = new SonarrLibraryService({
    sonarr: client as unknown as SonarrLibraryClient,
    getConfig: async () => SONARR_CONFIG,
    hasApiKey: async () => true,
    getDefaultTargetLang: async () => 'pt-BR',
    getBazarrRules: o.getBazarrRules,
    events: o.events,
    eventBatchMs: 0,
    readdir: async () => o.folder,
    log: { warn: () => undefined }
  })
  services.push(service)
  return { service, client: client as never }
}

async function settledSeries(
  service: SonarrLibraryService,
  input?: { refresh?: boolean }
): Promise<SeriesCoverage> {
  for (let i = 0; i < 200; i++) {
    const res = await service.listSeries(input)
    if (res.items[0].coverage.state !== 'pending') return res.items[0].coverage
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error('coverage never settled')
}

describe('Sonarr coverage with Bazarr rules', () => {
  const ptPtOnly = { 1: ['pt-PT'] }

  it('keeps the current rule without Bazarr: pt-PT does not cover pt-BR', async () => {
    const { service } = makeSonarr({ folder: showFolder(1, ptPtOnly) })
    expect(await settledSeries(service)).toMatchObject({ state: 'ready', covered: 0, total: 1 })
  })

  it('counts a pt-PT subtitle for a pt-BR target through the Bazarr equivalence', async () => {
    const bazarr = bazarrRules({
      equivalences: [PT_PT_TO_PT_BR],
      profiles: [WANTS_ENGLISH],
      series: [{ sonarrSeriesId: 7, path: '/tv/Show', profileId: 1 }]
    })
    const { service } = makeSonarr({
      folder: showFolder(1, ptPtOnly),
      getBazarrRules: bazarr.provider
    })
    expect(await settledSeries(service)).toMatchObject({ state: 'ready', covered: 1, total: 1 })
  })

  it('does not apply an equivalence in the reverse direction', async () => {
    const bazarr = bazarrRules({
      equivalences: [PT_BR_TO_PT_PT],
      profiles: [WANTS_ENGLISH],
      series: [{ sonarrSeriesId: 7, path: '/tv/Show', profileId: 1 }]
    })
    const { service } = makeSonarr({
      folder: showFolder(1, ptPtOnly),
      getBazarrRules: bazarr.provider
    })
    expect(await settledSeries(service)).toMatchObject({ state: 'ready', covered: 0, total: 1 })
  })

  it('does not let a forced subtitle count, even through an equivalence', async () => {
    const bazarr = bazarrRules({
      equivalences: [PT_PT_TO_PT_BR],
      profiles: [WANTS_ENGLISH],
      series: [{ sonarrSeriesId: 7, path: '/tv/Show', profileId: 1 }]
    })
    const { service } = makeSonarr({
      folder: [...showFolder(1), 'Show.S01E01.pt-PT.forced.srt'],
      getBazarrRules: bazarr.provider
    })
    expect(await settledSeries(service)).toMatchObject({ state: 'ready', covered: 0, total: 1 })
  })

  it('marks a series without a Bazarr profile as not_wanted, computes no X/Y and stays out of pendingCount', async () => {
    const bazarr = bazarrRules({
      profiles: [WANTS_ENGLISH],
      series: [{ sonarrSeriesId: 7, path: '/tv/Show', profileId: null }]
    })
    const { service, client } = makeSonarr({
      folder: showFolder(3),
      episodeCount: 3,
      getBazarrRules: bazarr.provider
    })

    const res = await service.listSeries({ visibleIds: [7] })
    expect(res.items[0].coverage).toEqual({ state: 'not_wanted' })
    expect(res.pendingCount).toBe(0)
    expect(res.computing).toBe(false)

    await service.prioritize([7])
    // Nothing is queued for it: no episode lists were fetched.
    await new Promise((r) => setTimeout(r, 20))
    expect(client.listEpisodes).not.toHaveBeenCalled()
  })

  it('keeps the episodes available on the detail of a not_wanted series, flagged notWanted', async () => {
    const bazarr = bazarrRules({
      series: [{ sonarrSeriesId: 7, path: '/tv/Show', profileId: null }]
    })
    const { service } = makeSonarr({
      folder: showFolder(2, { 1: ['pt-BR'] }),
      episodeCount: 2,
      getBazarrRules: bazarr.provider
    })
    const detail = await service.getSeriesDetail({ seriesId: 7 })
    expect(detail.notWanted).toBe(true)
    expect(detail.coverage.total).toBe(2)
    expect(detail.episodes.map((e) => e.covered)).toEqual([true, false])
  })

  it('treats a profile with nothing countable (forced-only) as not_wanted', async () => {
    const bazarr = bazarrRules({
      profiles: [{ id: 3, name: 'Forced only', languages: [] }],
      series: [{ sonarrSeriesId: 7, path: '/tv/Show', profileId: 3 }]
    })
    const { service } = makeSonarr({ folder: showFolder(1), getBazarrRules: bazarr.provider })
    expect((await service.listSeries()).items[0].coverage).toEqual({ state: 'not_wanted' })
  })

  it('applies the series rule to every episode (the profile belongs to the series)', async () => {
    const bazarr = bazarrRules({
      equivalences: [PT_PT_TO_PT_BR],
      profiles: [WANTS_ENGLISH],
      series: [{ sonarrSeriesId: 7, path: '/tv/Show', profileId: 1 }]
    })
    const { service } = makeSonarr({
      folder: showFolder(3, { 1: ['pt-PT'], 3: ['pt-BR'] }),
      episodeCount: 3,
      getBazarrRules: bazarr.provider
    })
    expect(await settledSeries(service)).toMatchObject({ state: 'ready', covered: 2, total: 3 })
    const detail = await service.getSeriesDetail({ seriesId: 7 })
    expect(detail.notWanted).toBe(false)
    expect(detail.episodes.map((e) => e.covered)).toEqual([true, false, true])
  })

  it('falls back to normal coverage when Bazarr is down', async () => {
    const bazarr = bazarrRules({ down: true })
    const { service } = makeSonarr({
      folder: showFolder(1, ptPtOnly),
      getBazarrRules: bazarr.provider
    })
    expect(await settledSeries(service)).toMatchObject({ state: 'ready', covered: 0, total: 1 })
  })

  it('falls back to normal coverage when the rules provider itself throws', async () => {
    const { service } = makeSonarr({
      folder: showFolder(1, ptPtOnly),
      getBazarrRules: async () => {
        throw new Error('boom')
      }
    })
    expect(await settledSeries(service)).toMatchObject({ state: 'ready', covered: 0, total: 1 })
  })

  it('ignores equivalences and not_wanted for a series Bazarr does not know', async () => {
    const bazarr = bazarrRules({
      equivalences: [PT_PT_TO_PT_BR],
      profiles: [WANTS_ENGLISH],
      series: [{ sonarrSeriesId: 99, path: '/tv/Another Show', profileId: null }]
    })
    const { service } = makeSonarr({
      folder: showFolder(1, ptPtOnly),
      getBazarrRules: bazarr.provider
    })
    expect(await settledSeries(service)).toMatchObject({ state: 'ready', covered: 0, total: 1 })
  })

  it('re-reads the Bazarr rules only on Refresh', async () => {
    const bazarr = bazarrRules({
      profiles: [WANTS_ENGLISH],
      series: [{ sonarrSeriesId: 7, path: '/tv/Show', profileId: 1 }]
    })
    const { service } = makeSonarr({ folder: showFolder(1), getBazarrRules: bazarr.provider })

    await service.listSeries()
    await service.listSeries()
    expect(bazarr.client.listLanguageProfiles).toHaveBeenCalledTimes(1)

    await service.listSeries({ refresh: true })
    expect(bazarr.client.listLanguageProfiles).toHaveBeenCalledTimes(2)
  })

  it('a rules change shows up on the next list without touching the 6 h subtitle cache', async () => {
    let profileId: number | null = 1
    const client = {
      listSeries: vi.fn(async () => [{ sonarrSeriesId: 7, path: '/tv/Show', profileId }]),
      listMovies: vi.fn(async () => []),
      readLanguageEquivalences: vi.fn(async () => []),
      listLanguageProfiles: vi.fn(async () => [WANTS_ENGLISH])
    }
    const index = new BazarrLibraryIndex(client as unknown as BazarrLibraryClient)
    const { service, client: sonarr } = makeSonarr({
      folder: showFolder(1, { 1: ['pt-BR'] }),
      getBazarrRules: (opts) => index.rules(BAZARR_CONFIG, opts)
    })

    expect(await settledSeries(service)).toMatchObject({ state: 'ready', covered: 1 })
    profileId = null
    expect((await service.listSeries({ refresh: true })).items[0].coverage).toEqual({
      state: 'not_wanted'
    })
    profileId = 1
    await service.listSeries({ refresh: true })
    expect(await settledSeries(service)).toMatchObject({ state: 'ready', covered: 1 })
    expect(sonarr.listEpisodes).toHaveBeenCalled()
  })

  it('notifyRulesChanged asks the renderer to refetch without dropping the cache', async () => {
    const events = createEventBus()
    const seen: LibraryCoverageUpdatedEvent[] = []
    events.subscribe((e) => {
      if (e.channel === 'library:coverage-updated') seen.push(e.payload)
    })
    const { service, client } = makeSonarr({ folder: showFolder(1), events })
    await settledSeries(service)
    seen.length = 0

    service.notifyRulesChanged()
    expect(seen).toEqual([{ service: 'sonarr', ids: [], invalidated: true }])

    await service.listSeries()
    expect(client.listEpisodes).toHaveBeenCalledTimes(1)
  })
})

// ---------------------------------------------------------------------------
// Radarr
// ---------------------------------------------------------------------------

const MOVIE: RadarrMovie = {
  id: 5,
  title: 'Filme',
  year: 2021,
  tmdbId: null,
  imdbId: null,
  hasFile: true,
  path: '/movies/Filme (2021)',
  filePath: '/movies/Filme (2021)/Filme (2021).mkv',
  embeddedSubtitles: [],
  audioLanguage: null,
  overview: null,
  added: null,
  tags: [],
  posterUrl: null,
  backdropUrl: null
}

function makeRadarr(o: {
  folder: string[]
  movie?: Partial<RadarrMovie>
  getBazarrRules?: BazarrRulesProvider
}): RadarrLibraryService {
  const movie = { ...MOVIE, ...o.movie }
  const client = {
    listMovies: vi.fn(async () => [movie]),
    getMovie: vi.fn(async () => movie),
    invalidate: vi.fn()
  }
  const service = new RadarrLibraryService({
    radarr: client as unknown as RadarrLibraryClient,
    getConfig: async () => RADARR_CONFIG,
    hasApiKey: async () => true,
    getDefaultTargetLang: async () => 'pt-BR',
    getBazarrRules: o.getBazarrRules,
    eventBatchMs: 0,
    readdir: async () => o.folder,
    log: { warn: () => undefined }
  })
  services.push(service)
  return service
}

async function settledMovie(service: RadarrLibraryService): Promise<unknown> {
  for (let i = 0; i < 200; i++) {
    const res = await service.listMovies()
    if (res.items[0].coverage.state !== 'pending') return res.items[0].coverage
    await new Promise((r) => setTimeout(r, 5))
  }
  throw new Error('coverage never settled')
}

describe('Radarr coverage with Bazarr rules', () => {
  const folder = ['Filme (2021).mkv', 'Filme (2021).pt-PT.srt']

  it('keeps the current rule without Bazarr', async () => {
    expect(await settledMovie(makeRadarr({ folder }))).toMatchObject({
      state: 'ready',
      covered: false
    })
  })

  it('counts pt-PT for a pt-BR target through the equivalence, and not in reverse', async () => {
    const forward = bazarrRules({
      equivalences: [PT_PT_TO_PT_BR],
      profiles: [WANTS_ENGLISH],
      movies: [{ radarrId: 5, path: '/movies/Filme (2021)/Filme (2021).mkv', profileId: 1 }]
    })
    expect(
      await settledMovie(makeRadarr({ folder, getBazarrRules: forward.provider }))
    ).toMatchObject({
      state: 'ready',
      covered: true
    })

    const reverse = bazarrRules({
      equivalences: [PT_BR_TO_PT_PT],
      profiles: [WANTS_ENGLISH],
      movies: [{ radarrId: 5, path: '/movies/Filme (2021)/Filme (2021).mkv', profileId: 1 }]
    })
    expect(
      await settledMovie(makeRadarr({ folder, getBazarrRules: reverse.provider }))
    ).toMatchObject({
      state: 'ready',
      covered: false
    })
  })

  it('marks a movie without a Bazarr profile as not_wanted, keeping its subtitles for manual use', async () => {
    const bazarr = bazarrRules({
      profiles: [WANTS_ENGLISH],
      movies: [{ radarrId: 5, path: '/movies/Filme (2021)/Filme (2021).mkv', profileId: null }]
    })
    const service = makeRadarr({ folder, getBazarrRules: bazarr.provider })
    const coverage = await settledMovie(service)
    expect(coverage).toMatchObject({ state: 'not_wanted', fileMissing: false })
    expect((coverage as { subtitles: unknown[] }).subtitles).toHaveLength(1)

    const detail = await service.getMovieDetail({ movieId: 5 })
    expect(detail.coverage.state).toBe('not_wanted')
    expect((await service.listMovies()).pendingCount).toBe(0)
  })

  it('falls back to normal coverage when Bazarr is down or does not know the movie', async () => {
    const down = bazarrRules({ down: true })
    expect(await settledMovie(makeRadarr({ folder, getBazarrRules: down.provider }))).toMatchObject(
      {
        state: 'ready',
        covered: false
      }
    )

    const unaware = bazarrRules({
      equivalences: [PT_PT_TO_PT_BR],
      profiles: [WANTS_ENGLISH],
      movies: [{ radarrId: 9, path: '/movies/Outro (2020)/Outro (2020).mkv', profileId: null }]
    })
    expect(
      await settledMovie(makeRadarr({ folder, getBazarrRules: unaware.provider }))
    ).toMatchObject({
      state: 'ready',
      covered: false
    })
  })

  it('does not count a forced subtitle through an equivalence', async () => {
    const bazarr = bazarrRules({
      equivalences: [PT_PT_TO_PT_BR],
      profiles: [WANTS_ENGLISH],
      movies: [{ radarrId: 5, path: '/movies/Filme (2021)/Filme (2021).mkv', profileId: 1 }]
    })
    const service = makeRadarr({
      folder: ['Filme (2021).mkv', 'Filme (2021).pt-PT.forced.srt'],
      getBazarrRules: bazarr.provider
    })
    expect(await settledMovie(service)).toMatchObject({ state: 'ready', covered: false })
  })

  it('answers no-file before looking at Bazarr', async () => {
    const bazarr = bazarrRules({
      movies: [{ radarrId: 5, path: '/movies/Filme (2021)/Filme (2021).mkv', profileId: null }]
    })
    const service = makeRadarr({
      folder,
      movie: { hasFile: false, filePath: null },
      getBazarrRules: bazarr.provider
    })
    expect((await service.listMovies()).items[0].coverage).toEqual({ state: 'no-file' })
  })
})
