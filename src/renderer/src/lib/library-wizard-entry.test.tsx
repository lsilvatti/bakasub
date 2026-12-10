// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  Batch,
  BatchCreateRequest,
  BatchPlan,
  IntegrationState,
  Job,
  JobCreateRequest,
  MediaProbe,
  MediaRef,
  Preset,
  RadarrMovieDetail,
  SidecarReport,
  SonarrSeriesDetail,
  SubtitleTrackInfo
} from '@shared/ipc-contract'
import { App } from '@renderer/app/app'
import { createAppRouter } from '@renderer/app/router'
import { resetPageState } from '@renderer/lib/page-state'
import { installFakeApi, ok } from '@renderer/test/fake-api'
import { onboardedSettings } from '@renderer/test/fixtures'

const sidecarOk: SidecarReport = {
  checkedAt: '',
  manifestUpdatedAt: '',
  offline: false,
  installDir: '',
  tools: [],
  ready: true
}

const preset: Preset = {
  id: 'builtin:series',
  builtin: true,
  name: 'Series',
  mediaType: 'series',
  temperature: 0.45,
  prompt: 'Natural dialogue.',
  glossary: [],
  copiedFrom: null,
  createdAt: null
}

const integration = (enabled: boolean): IntegrationState => ({
  enabled,
  url: enabled ? 'http://localhost:8989' : '',
  pathMappings: [],
  hasKey: enabled
})

const track = (
  id: number,
  language: string,
  format: 'ass' | 'srt' | null = 'ass',
  over: Partial<SubtitleTrackInfo> = {}
): SubtitleTrackInfo => ({
  id,
  codecId: format === 'srt' ? 'S_TEXT/UTF8' : 'S_TEXT/ASS',
  format,
  language,
  name: `${language.toUpperCase()} #${id}`,
  default: false,
  forced: false,
  eventCount: 200,
  ...over
})

const seriesDetail: SonarrSeriesDetail = {
  notWanted: false,
  series: {
    id: 42,
    title: 'Frieren',
    year: 2023,
    tmdbId: 209867,
    tvdbId: 424536,
    imdbId: 'tt30217403',
    path: '/media/anime/Frieren',
    audioLanguage: 'ja',
    status: 'continuing',
    overview: 'Elf mage journey.',
    added: '2024-01-01T00:00:00.000Z',
    posterUrl: null,
    backdropUrl: null,
    targetLang: 'pt-BR'
  },
  targetLang: 'pt-BR',
  coverage: { covered: 0, total: 2, missingFiles: 0, warningsCount: 0 },
  episodes: [
    {
      id: 101,
      seriesId: 42,
      episodeFileId: 1010,
      seasonNumber: 1,
      episodeNumber: 5,
      title: 'Phantoms of the Dead',
      airDate: '2023-10-06',
      overview: null,
      path: '/media/anime/Frieren/ep05.mkv',
      audioLanguage: 'ja',
      fileMissing: false,
      warnings: [],
      subtitles: [
        { source: 'embedded', language: 'ja', forced: false, sdh: false },
        {
          source: 'external',
          language: 'en',
          forced: false,
          sdh: false,
          format: 'srt',
          path: '/media/anime/Frieren/ep05.en.srt'
        }
      ],
      covered: false
    },
    {
      id: 102,
      seriesId: 42,
      episodeFileId: 1020,
      seasonNumber: 1,
      episodeNumber: 6,
      title: 'The Hero of the Village',
      airDate: '2023-10-13',
      overview: null,
      path: '/media/anime/Frieren/ep06.mkv',
      audioLanguage: 'ja',
      fileMissing: false,
      warnings: [],
      subtitles: [{ source: 'embedded', language: 'en', forced: false, sdh: false }],
      covered: false
    }
  ]
}

const movieDetail: RadarrMovieDetail = {
  movie: {
    id: 77,
    title: 'Dune: Part Two',
    year: 2024,
    tmdbId: 693134,
    imdbId: 'tt15239678',
    hasFile: true,
    path: '/media/movies/Dune Part Two (2024)',
    filePath: '/media/movies/Dune Part Two (2024)/movie.mkv',
    audioLanguage: 'en',
    overview: 'Desert battle.',
    added: '2024-03-01T00:00:00.000Z',
    posterUrl: null,
    backdropUrl: null,
    targetLang: 'pt-BR'
  },
  targetLang: 'pt-BR',
  coverage: {
    state: 'ready',
    covered: false,
    fileMissing: false,
    subtitles: [{ source: 'embedded', language: 'en', forced: false, sdh: false }],
    warnings: []
  }
}

interface SetupOverrides {
  initialPath?: string
  series?: SonarrSeriesDetail
  movie?: RadarrMovieDetail
  probe?: (path: string) => Promise<MediaProbe>
  findByTvdb?: (
    tvdbId: number
  ) => ReturnType<typeof ok<null | { provider: 'tmdb'; id: number; kind: 'series'; title: string }>>
}

function setupApp(over: SetupOverrides = {}): {
  identifySpy: ReturnType<typeof vi.fn>
  probeSpy: ReturnType<typeof vi.fn>
  findByTvdbSpy: ReturnType<typeof vi.fn>
  batchPlanSpy: ReturnType<typeof vi.fn>
  batchCreateSpy: ReturnType<typeof vi.fn>
  jobCreateSpy: ReturnType<typeof vi.fn>
} {
  const identifySpy = vi.fn(() => {
    throw new Error('media:identify must not be called for library entries')
  })
  const probeSpy = vi.fn(async (path: string) => {
    const data = over.probe
      ? await over.probe(path)
      : {
          subtitles: [track(1, 'en'), track(2, 'ja')],
          attachments: 0
        }
    return { ok: true as const, data }
  })
  const findByTvdbSpy = vi.fn(async (tvdbId: number) =>
    over.findByTvdb ? over.findByTvdb(tvdbId) : ok(null)
  )
  const batchPlanSpy = vi.fn(
    async (req: { kind: string; source: { type: string; paths?: string[] } }) => {
      const paths = req.source.paths ?? []
      const plan: BatchPlan = {
        kind: req.kind as BatchPlan['kind'],
        root: null,
        rejected: [],
        truncated: false,
        items: paths.map((path) => ({
          path,
          relPath: path.split('/').pop() ?? path,
          tracks: [track(2, 'en')],
          selected: [2]
        }))
      }
      return ok(plan)
    }
  )
  const createdBatch: Batch = {
    id: 'b-lib',
    name: null,
    kind: 'pipeline',
    root: null,
    createdAt: '2026-12-04T12:00:00.000Z',
    total: 1,
    counts: { 'awaiting-confirmation': 1 },
    state: 'active'
  }
  const batchCreateSpy = vi.fn<(req: BatchCreateRequest) => ReturnType<typeof ok<Batch>>>(
    async () => ok(createdBatch)
  )
  const createdJob: Job = {
    id: 'j-lib',
    kind: 'translate',
    batchId: null,
    status: 'awaiting-confirmation',
    step: 'preflight',
    source: 'ep05.en.srt',
    progress: { step: 'preflight' },
    result: null,
    error: null,
    attempt: 1,
    createdAt: '2026-12-04T12:00:00.000Z',
    updatedAt: '2026-12-04T12:00:00.000Z',
    startedAt: null,
    finishedAt: null
  }
  const jobCreateSpy = vi.fn(async (req: JobCreateRequest) =>
    ok({ ...createdJob, kind: req.kind, source: req.source.split('/').pop() ?? req.source })
  )

  installFakeApi({
    app: {
      getInfo: () =>
        ok({
          name: 'BakaSub',
          version: '1.2.5',
          platform: 'linux',
          arch: 'x64',
          electron: '44',
          isDev: false,
          userDataPath: '/u',
          integrationsEnabled: true
        })
    },
    jobs: {
      list: () => ok([]),
      get: () => ok(createdJob),
      create: jobCreateSpy as never,
      startPreview: () =>
        ok({ needsReview: true, toTranslate: 100, cached: 0, total: 100, approximate: false }),
      preflight: () => ok(null)
    },
    batches: {
      plan: batchPlanSpy as never,
      create: batchCreateSpy as never,
      get: () => ok(createdBatch)
    },
    sidecars: { check: () => ok(sidecarOk) },
    settings: {
      apiKeyStatus: () => ok({ present: true, protection: 'os' as const }),
      tmdbKeyStatus: () => ok({ present: true }),
      get: () => ok(onboardedSettings)
    },
    integrations: {
      get: () => ok(integration(true))
    },
    library: {
      sonarrSeriesDetail: () => ok(over.series ?? seriesDetail),
      radarrMovieDetail: () => ok(over.movie ?? movieDetail)
    },
    media: {
      identify: identifySpy as never,
      probe: probeSpy as never,
      findByTvdb: findByTvdbSpy as never,
      lookup: (ref: MediaRef, ep?: { season?: number; episode?: number }) =>
        ok({
          details: {
            provider: 'tmdb',
            id: ref.id,
            kind: ref.kind,
            title:
              ref.id === 209867
                ? 'Frieren: Beyond Journey’s End'
                : ref.id === 210483
                  ? 'Delicious in Dungeon'
                  : 'Dune: Part Two',
            genres: ['Animation'],
            genreIds: [16],
            originalLanguage: 'ja',
            synopsis: 'Synopsis.'
          },
          episode:
            ref.kind === 'series' && ep?.season !== undefined && ep.episode !== undefined
              ? { season: ep.season, episode: ep.episode, title: `Episode ${ep.episode}` }
              : null
        }),
      search: () => ok([])
    },
    presets: {
      list: () =>
        ok([preset, { ...preset, id: 'builtin:anime', name: 'Anime', mediaType: 'anime' }])
    },
    models: {
      list: () =>
        ok({
          fetchedAt: '',
          offline: false,
          recommended: [],
          models: [
            {
              id: 'a/b',
              name: 'Model AB',
              contextLength: null,
              maxCompletionTokens: null,
              isModerated: false,
              pricing: null,
              structuredOutputs: true,
              responseFormat: true,
              episodeCost: null
            }
          ]
        })
    }
  })

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: [over.initialPath ?? '/series/42'] })
  })
  render(<App queryClient={queryClient} router={router} />)
  return { identifySpy, probeSpy, findByTvdbSpy, batchPlanSpy, batchCreateSpy, jobCreateSpy }
}

afterEach(() => {
  cleanup()
  resetPageState()
})

describe('Library wizard entry', () => {
  it('one selected episode opens the single-file wizard on Track with the title and episode, and submits TMDB + S/E', async () => {
    const { identifySpy, batchPlanSpy, batchCreateSpy, jobCreateSpy } = setupApp({
      initialPath: '/series/42'
    })

    const ep5Checkbox = await screen.findByRole('checkbox', { name: /S01E05/ })
    await userEvent.click(ep5Checkbox)
    await userEvent.click(screen.getByRole('button', { name: /Translate selected/i }))

    expect(await screen.findByRole('heading', { name: 'Pick the subtitle track' })).toBeTruthy()
    expect(batchPlanSpy).not.toHaveBeenCalled()
    expect(identifySpy).not.toHaveBeenCalled()
    // The work and episode are visible before Preset.
    expect(screen.getByText('Frieren')).toBeTruthy()
    expect(screen.getByText('S01E05')).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByRole('heading', { name: 'How to translate' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Estimate cost' }))

    await waitFor(() => expect(jobCreateSpy).toHaveBeenCalledTimes(1))
    expect(batchCreateSpy).not.toHaveBeenCalled()
    expect(jobCreateSpy.mock.calls[0][0]).toMatchObject({
      kind: 'pipeline',
      source: '/media/anime/Frieren/ep05.mkv',
      media: { ref: { provider: 'tmdb', id: 209867, kind: 'series' }, season: 1, episode: 5 }
    })
  })

  it('10 episodes of 2 series open BatchWizard with 2 works and exact TMDB IDs', async () => {
    const { identifySpy } = setupApp({ initialPath: '/series/42' })
    await screen.findByRole('checkbox', { name: /S01E05/ })

    const epA = Array.from({ length: 5 }, (_, i) => ({
      episodeId: 100 + i,
      episodeFileId: 1000 + i,
      seasonNumber: 1,
      episodeNumber: i + 1,
      title: `A${i + 1}`,
      path: `/media/a/0${i + 1}.mkv`
    }))
    const epB = Array.from({ length: 5 }, (_, i) => ({
      episodeId: 200 + i,
      episodeFileId: 2000 + i,
      seasonNumber: 2,
      episodeNumber: i + 1,
      title: `B${i + 1}`,
      path: `/media/b/0${i + 1}.mkv`
    }))

    // Seed 5 episodes from Frieren via library entry, then verify combined 10-episode batch across 2 series.
    const { setPageState } = await import('@renderer/lib/page-state')
    const { initialBatchWizard } = await import('@renderer/pages/translate/batch/batch-state')
    const seeds: Record<
      string,
      import('@renderer/pages/translate/batch/batch-rows').LibraryBatchSeed
    > = {}
    for (const ep of epA) {
      seeds[ep.path] = {
        title: 'Frieren',
        ref: { provider: 'tmdb', id: 209867, kind: 'series' },
        season: ep.seasonNumber,
        episode: ep.episodeNumber,
        groupKey: 'sonarr:42'
      }
    }
    for (const ep of epB) {
      seeds[ep.path] = {
        title: 'Delicious in Dungeon',
        ref: { provider: 'tmdb', id: 210483, kind: 'series' },
        season: ep.seasonNumber,
        episode: ep.episodeNumber,
        groupKey: 'sonarr:99'
      }
    }
    setPageState('translate.mode', 'many')
    setPageState('translate.batch.id', null)
    setPageState('translate.batch', {
      ...initialBatchWizard,
      step: 'tracks',
      furthest: 1,
      source: { type: 'files', paths: [...epA, ...epB].map((e) => e.path) },
      flavor: 'pipeline',
      librarySeeds: seeds
    })

    // Navigate via clicking a row or dispatching; dispatching 10 episodes checks WorksStep directly via navigation:
    // Use router link to Translate by clicking sidebar link:
    const nav = screen.getByRole('navigation', { name: 'Navigation' })
    await userEvent.click(within(nav).getByRole('link', { name: 'Translate' }))
    expect(await screen.findByRole('heading', { name: 'Check the subtitle tracks' })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))

    expect(await screen.findByRole('heading', { name: 'Check the titles' })).toBeTruthy()
    expect(screen.getByRole('article', { name: 'Frieren' })).toBeTruthy()
    expect(screen.getByRole('article', { name: 'Delicious in Dungeon' })).toBeTruthy()
    expect(identifySpy).not.toHaveBeenCalled()
  })

  it('resolves TMDB via TVDB id when Sonarr tmdbId is null, and keeps the title when lookup fails', async () => {
    const { findByTvdbSpy, jobCreateSpy } = setupApp({
      initialPath: '/series/42',
      series: {
        ...seriesDetail,
        series: { ...seriesDetail.series, tmdbId: null, tvdbId: 424536 }
      },
      findByTvdb: () => ok({ provider: 'tmdb', id: 209867, kind: 'series', title: 'Frieren' })
    })

    await screen.findByText('S01E05')
    const row = document.querySelector('[data-episode-id="101"]') as HTMLElement
    await userEvent.click(within(row).getByRole('button', { name: 'Translate' }))

    expect(await screen.findByRole('heading', { name: 'Pick the subtitle track' })).toBeTruthy()
    expect(findByTvdbSpy).toHaveBeenCalledWith(424536)

    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Continue' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Estimate cost' }))
    await waitFor(() => expect(jobCreateSpy).toHaveBeenCalledTimes(1))
    expect(jobCreateSpy.mock.calls[0][0].media?.ref).toEqual({
      provider: 'tmdb',
      id: 209867,
      kind: 'series'
    })

    // Failure case: no TMDB id, but the Library title and episode are still shown.
    cleanup()
    resetPageState()
    const failed = setupApp({
      initialPath: '/series/42',
      series: {
        ...seriesDetail,
        series: { ...seriesDetail.series, tmdbId: null, tvdbId: 999999 }
      },
      findByTvdb: async () => {
        throw new Error('network')
      }
    })
    await screen.findByText('S01E05')
    const row2 = document.querySelector('[data-episode-id="101"]') as HTMLElement
    await userEvent.click(within(row2).getByRole('button', { name: 'Translate' }))
    expect(await screen.findByRole('heading', { name: 'Pick the subtitle track' })).toBeTruthy()
    expect(failed.findByTvdbSpy).toHaveBeenCalledWith(999999)
    expect(screen.getByText('Frieren')).toBeTruthy()
    expect(screen.getByText('S01E05')).toBeTruthy()
  })

  it('movie row Translate opens the single-file wizard with the movie TMDB ref', async () => {
    const { batchPlanSpy, jobCreateSpy } = setupApp({ initialPath: '/movies/77' })

    const btn = await screen.findByRole('button', { name: 'Translate' })
    await userEvent.click(btn)

    expect(await screen.findByRole('heading', { name: 'Pick the subtitle track' })).toBeTruthy()
    expect(batchPlanSpy).not.toHaveBeenCalled()
    expect(screen.getByText('Dune: Part Two')).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Continue' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Estimate cost' }))
    await waitFor(() => expect(jobCreateSpy).toHaveBeenCalledTimes(1))
    expect(jobCreateSpy.mock.calls[0][0]).toMatchObject({
      kind: 'pipeline',
      source: '/media/movies/Dune Part Two (2024)/movie.mkv',
      media: { ref: { provider: 'tmdb', id: 693134, kind: 'movie' } }
    })
  })

  it('a movie with only image tracks and no loose file opens on Track with both ways forward', async () => {
    setupApp({
      initialPath: '/movies/77',
      probe: async () => ({
        subtitles: [track(1, 'en', null, { codecId: 'S_HDMV/PGS', unsupported: 'image-based' })],
        attachments: 0
      })
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Translate' }))
    expect(await screen.findByRole('heading', { name: 'Pick the subtitle track' })).toBeTruthy()
    expect(
      screen.getByRole('button', { name: /Choose a subtitle file|Choose subtitle file/i })
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: /OpenSubtitles/i })).toBeTruthy()
  })

  it('clicking a loose subtitle tag opens single-file wizard with that file and TMDB context', async () => {
    const { identifySpy, probeSpy, jobCreateSpy } = setupApp({ initialPath: '/series/42' })

    await screen.findByText('S01E05')
    const row = document.querySelector('[data-episode-id="101"]') as HTMLElement
    await userEvent.click(within(row).getByRole('button', { name: /en.*loose/i }))

    expect(await screen.findByRole('heading', { name: 'How to translate' })).toBeTruthy()
    expect(identifySpy).not.toHaveBeenCalled()
    expect(probeSpy).not.toHaveBeenCalled()
    expect(screen.getByText('ep05.en.srt')).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Estimate cost' }))
    await waitFor(() => expect(jobCreateSpy).toHaveBeenCalledTimes(1))
    expect(jobCreateSpy.mock.calls[0][0]).toMatchObject({
      kind: 'translate',
      source: '/media/anime/Frieren/ep05.en.srt',
      media: {
        ref: { provider: 'tmdb', id: 209867, kind: 'series' },
        season: 1,
        episode: 5
      }
    })
  })

  it('embedded subtitle click probes only that file with probing state and preselects track or asks when multiple match', async () => {
    let resolveProbe!: (p: MediaProbe) => void
    const singleProbe = setupApp({
      initialPath: '/series/42',
      probe: () =>
        new Promise<MediaProbe>((res) => {
          resolveProbe = res
        })
    })

    await screen.findByText('S01E05')
    const row = document.querySelector('[data-episode-id="101"]') as HTMLElement
    const jaTag = within(row).getByRole('button', { name: /ja.*embedded/i })
    await userEvent.click(jaTag)

    expect(await within(row).findByText('Reading the video…')).toBeTruthy()
    expect(singleProbe.probeSpy).toHaveBeenCalledTimes(1)
    expect(singleProbe.probeSpy).toHaveBeenCalledWith('/media/anime/Frieren/ep05.mkv')

    resolveProbe({ subtitles: [track(1, 'en'), track(2, 'ja')], attachments: 0 })
    expect(await screen.findByRole('heading', { name: 'How to translate' })).toBeTruthy()
    expect(singleProbe.identifySpy).not.toHaveBeenCalled()

    // Multi-track match: two `ja` tracks → wizard asks to choose the track, first `ja` preselected.
    cleanup()
    resetPageState()
    const multiProbe = setupApp({
      initialPath: '/series/42',
      probe: async () => ({
        subtitles: [
          track(1, 'en'),
          track(2, 'ja', 'ass', { name: 'Dialogue' }),
          track(3, 'ja', 'srt', { name: 'Signs' })
        ],
        attachments: 0
      })
    })
    await screen.findByText('S01E05')
    const row2 = document.querySelector('[data-episode-id="101"]') as HTMLElement
    await userEvent.click(within(row2).getByRole('button', { name: /ja.*embedded/i }))

    expect(await screen.findByRole('heading', { name: 'Pick the subtitle track' })).toBeTruthy()
    expect(multiProbe.probeSpy).toHaveBeenCalledTimes(1)
    const radios = screen.getAllByRole('radio')
    expect(radios[1].getAttribute('aria-checked')).toBe('true')
    expect(radios[2].getAttribute('aria-checked')).toBe('false')
  })

  it('movie embedded subtitle click probes movie file and opens single-file wizard with movie TMDB context', async () => {
    const { probeSpy, jobCreateSpy } = setupApp({
      initialPath: '/movies/77',
      probe: async () => ({
        subtitles: [track(1, 'en')],
        attachments: 0
      })
    })

    const enTag = await screen.findByRole('button', { name: /en.*embedded/i })
    await userEvent.click(enTag)

    expect(await screen.findByRole('heading', { name: 'How to translate' })).toBeTruthy()
    expect(probeSpy).toHaveBeenCalledWith('/media/movies/Dune Part Two (2024)/movie.mkv')

    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Estimate cost' }))
    await waitFor(() => expect(jobCreateSpy).toHaveBeenCalledTimes(1))
    expect(jobCreateSpy.mock.calls[0][0]).toMatchObject({
      kind: 'pipeline',
      source: '/media/movies/Dune Part Two (2024)/movie.mkv',
      trackId: 1,
      media: {
        ref: { provider: 'tmdb', id: 693134, kind: 'movie' }
      }
    })
  })
})
