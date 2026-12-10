// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet
} from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  IntegrationState,
  Job,
  SidecarReport,
  SonarrEpisodeItem,
  SonarrSeriesDetail
} from '@shared/ipc-contract'
import { App } from '@renderer/app/app'
import { createAppRouter, type RouterContext } from '@renderer/app/router'
import { AppShell } from '@renderer/components/layout/app-shell'
import type { LibraryWizardEntryHandler } from '@renderer/lib/library-wizard-entry'
import { installFakeApi, ok, type FakeApi } from '@renderer/test/fake-api'
import { onboardedSettings } from '@renderer/test/fixtures'
import { SeriesDetailPage } from './series-detail-page'

const sidecarOk: SidecarReport = {
  checkedAt: '',
  manifestUpdatedAt: '',
  offline: false,
  installDir: '',
  tools: [],
  ready: true
}

const job = (
  id: string,
  source: string,
  status: Job['status'],
  progress: Job['progress'] = { step: null }
): Job => ({
  id,
  kind: 'pipeline',
  batchId: null,
  status,
  step: progress.step,
  source,
  progress,
  result: null,
  error: null,
  attempt: 1,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  startedAt: null,
  finishedAt: null
})

function makeEpisode(
  over: Partial<SonarrEpisodeItem> & { id: number; seasonNumber: number; episodeNumber: number }
): SonarrEpisodeItem {
  const s = String(over.seasonNumber).padStart(2, '0')
  const e = String(over.episodeNumber).padStart(2, '0')
  return {
    seriesId: 42,
    episodeFileId: over.id * 10,
    title: `Episode ${over.episodeNumber}`,
    airDate: '2024-01-01',
    overview: null,
    path: `/media/anime/Starlight/Season ${s}/Starlight.S${s}E${e}.mkv`,
    audioLanguage: 'ja',
    fileMissing: false,
    warnings: [],
    subtitles: [],
    covered: false,
    ...over
  }
}

function makeDetail(over: Partial<SonarrSeriesDetail> = {}): SonarrSeriesDetail {
  const episodes = over.episodes ?? [
    makeEpisode({
      id: 101,
      seasonNumber: 1,
      episodeNumber: 1,
      title: 'The Platform Nine Express',
      covered: true,
      subtitles: [
        { source: 'embedded', language: 'en', forced: false, sdh: false },
        {
          source: 'external',
          language: 'pt-BR',
          forced: false,
          sdh: false,
          format: 'srt',
          path: '/media/anime/Starlight/Season 01/Starlight.S01E01.pt-BR.srt'
        }
      ]
    }),
    makeEpisode({
      id: 102,
      seasonNumber: 1,
      episodeNumber: 2,
      title: 'Signals in the Titan Fog',
      covered: false,
      subtitles: [
        { source: 'embedded', language: 'en', forced: false, sdh: false },
        { source: 'embedded', language: 'pt-BR', forced: true, sdh: false }
      ]
    }),
    makeEpisode({
      id: 103,
      seasonNumber: 2,
      episodeNumber: 1,
      title: 'Mercury Rails',
      covered: false,
      subtitles: [
        {
          source: 'external',
          language: 'en',
          forced: false,
          sdh: false,
          format: 'ass',
          path: '/media/anime/Starlight/Season 02/Starlight.S02E01.en.ass'
        }
      ]
    })
  ]

  const covered = episodes.filter((ep) => ep.covered).length
  const missingFiles = episodes.filter((ep) => ep.fileMissing).length

  return {
    notWanted: false,
    series: {
      id: 42,
      title: 'Starlight Courier',
      year: 2024,
      tmdbId: 241890,
      tvdbId: 778899,
      imdbId: 'tt1234567',
      path: '/media/anime/Starlight',
      audioLanguage: 'ja',
      status: 'continuing',
      overview: 'A young courier inherits the night run of the starlight express.',
      added: '2026-11-01T00:00:00.000Z',
      posterUrl: 'bakasub-media://sonarr/42/poster',
      backdropUrl: 'bakasub-media://sonarr/42/fanart',
      targetLang: 'pt-BR',
      ...over.series
    },
    targetLang: over.targetLang !== undefined ? over.targetLang : 'pt-BR',
    coverage: over.coverage ?? {
      covered,
      total: episodes.length,
      missingFiles,
      warningsCount: 0
    },
    episodes
  }
}

interface SetupOptions {
  sonarrEnabled?: boolean
  jobs?: Job[]
  detailResponse?: (input: {
    seriesId: number
    targetLang?: string
    refresh?: boolean
  }) => ReturnType<typeof ok<SonarrSeriesDetail>>
  onWizardEntry?: LibraryWizardEntryHandler
  useAppRouter?: boolean
}

function setup(opts: SetupOptions = {}): {
  fake: FakeApi
  onWizardEntry: ReturnType<typeof vi.fn<LibraryWizardEntryHandler>>
} {
  const sonarrEnabled = opts.sonarrEnabled ?? true
  const sonarrState: IntegrationState = {
    enabled: sonarrEnabled,
    url: sonarrEnabled ? 'http://sonarr:8989' : '',
    pathMappings: [],
    hasKey: sonarrEnabled
  }

  const fake = installFakeApi({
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
    jobs: { list: () => ok(opts.jobs ?? []) },
    sidecars: { check: () => ok(sidecarOk) },
    settings: {
      apiKeyStatus: () => ok({ present: true, protection: 'os' as const }),
      get: () => ok(onboardedSettings)
    },
    integrations: {
      get: (id) =>
        ok(
          id === 'sonarr'
            ? sonarrState
            : { enabled: false, url: '', pathMappings: [], hasKey: false }
        ),
      sonarrFolders: () => ok([]),
      sonarrTags: () => ok([]),
      lastAttempt: () => ok(null)
    },
    library: {
      sonarrSeries: () => ok({ targetLang: 'pt-BR', items: [], computing: false, pendingCount: 0 }),
      sonarrSeriesDetail: opts.detailResponse ?? (() => ok(makeDetail()))
    }
  })

  const onWizardEntry = vi.fn<LibraryWizardEntryHandler>(opts.onWizardEntry ?? (() => undefined))
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

  if (opts.useAppRouter) {
    const router = createAppRouter({
      queryClient,
      history: createMemoryHistory({ initialEntries: ['/series/42'] })
    })
    render(<App queryClient={queryClient} router={router} />)
  } else {
    const rootRoute = createRootRouteWithContext<RouterContext>()({ component: Outlet })
    const shellRoute = createRoute({
      getParentRoute: () => rootRoute,
      id: 'shell',
      component: AppShell
    })
    const detailRoute = createRoute({
      getParentRoute: () => shellRoute,
      path: '/series/$seriesId',
      component: () => <SeriesDetailPage onWizardEntry={onWizardEntry} />
    })
    const seriesRoute = createRoute({
      getParentRoute: () => shellRoute,
      path: '/series',
      component: () => <div>Series list</div>
    })
    const queueRoute = createRoute({
      getParentRoute: () => shellRoute,
      path: '/queue',
      component: () => <div>Queue screen</div>
    })
    const settingsRoute = createRoute({
      getParentRoute: () => shellRoute,
      path: '/settings',
      component: () => <div>Settings screen</div>
    })
    const routeTree = rootRoute.addChildren([
      shellRoute.addChildren([detailRoute, seriesRoute, queueRoute, settingsRoute])
    ])
    const router = createRouter({
      routeTree,
      context: { queryClient },
      history: createMemoryHistory({ initialEntries: ['/series/42'] })
    })
    render(
      <App
        queryClient={queryClient}
        router={router as unknown as ReturnType<typeof createAppRouter>}
      />
    )
  }

  return { fake, onWizardEntry }
}

afterEach(cleanup)

describe('SeriesDetailPage', () => {
  it('renders header metadata, poster, backdrop, synopsis, coverage, and collapsible seasons', async () => {
    setup()

    expect(await screen.findByRole('heading', { name: 'Starlight Courier' })).toBeTruthy()
    expect(screen.getByText('2024')).toBeTruthy()
    expect(screen.getByText('Sonarr')).toBeTruthy()
    expect(
      screen.getByText('A young courier inherits the night run of the starlight express.')
    ).toBeTruthy()
    expect(screen.getByText('/media/anime/Starlight')).toBeTruthy()
    expect(screen.getByText('1/3')).toBeTruthy()

    const poster = screen.getByRole('img', { name: 'Starlight Courier' }) as HTMLImageElement
    expect(poster.getAttribute('src')).toBe('bakasub-media://sonarr/42/poster')

    // Backdrop image is mounted by AppShell BackdropProvider
    const backdropImg = document.querySelector(
      'img[src="bakasub-media://sonarr/42/fanart"]'
    ) as HTMLImageElement | null
    expect(backdropImg).toBeTruthy()

    // Newest season comes first and starts open; older seasons start collapsed
    const seasonButtons = screen.getAllByRole('button', { name: /^Season \d/ })
    expect(seasonButtons.map((b) => b.textContent)).toEqual([
      expect.stringContaining('Season 2'),
      expect.stringContaining('Season 1')
    ])
    expect(screen.getByText('Mercury Rails')).toBeTruthy()
    expect(screen.queryByText('The Platform Nine Express')).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: /Season 1/ }))
    expect(await screen.findByText('The Platform Nine Express')).toBeTruthy()
  })

  it('supports full season selection, partial indeterminate state, clear, and batch wizard callback', async () => {
    const { onWizardEntry } = setup()

    await userEvent.click(await screen.findByRole('button', { name: /Season 1/ }))
    await screen.findByText('The Platform Nine Express')

    const season1Checkbox = screen.getByRole('checkbox', {
      name: 'Select all episodes in Season 1'
    })
    const translateSelectedBtn = screen.getByRole('button', { name: /Translate selected/ })
    expect((translateSelectedBtn as HTMLButtonElement).disabled).toBe(true)

    // Select entire Season 1
    await userEvent.click(season1Checkbox)
    expect(season1Checkbox.getAttribute('aria-checked')).toBe('true')
    expect(translateSelectedBtn.textContent).toContain('(2)')
    expect(screen.getByText(/episodes selected/)).toBeTruthy()
    expect((translateSelectedBtn as HTMLButtonElement).disabled).toBe(false)

    // Deselect one episode → season checkbox becomes indeterminate (mixed)
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'S01E01 The Platform Nine Express' })
    )
    expect(season1Checkbox.getAttribute('aria-checked')).toBe('mixed')

    // Re-click season checkbox → selects all in Season 1 again
    await userEvent.click(season1Checkbox)
    expect(season1Checkbox.getAttribute('aria-checked')).toBe('true')

    // Trigger batch entry
    await userEvent.click(translateSelectedBtn)
    expect(onWizardEntry).toHaveBeenCalledTimes(1)
    expect(onWizardEntry).toHaveBeenCalledWith({
      kind: 'series-batch',
      trigger: 'selection',
      series: {
        kind: 'series',
        seriesId: 42,
        title: 'Starlight Courier',
        year: 2024,
        tmdbId: 241890,
        tvdbId: 778899,
        imdbId: 'tt1234567',
        targetLang: 'pt-BR'
      },
      episodes: [
        {
          episodeId: 101,
          episodeFileId: 1010,
          seasonNumber: 1,
          episodeNumber: 1,
          title: 'The Platform Nine Express',
          path: '/media/anime/Starlight/Season 01/Starlight.S01E01.mkv'
        },
        {
          episodeId: 102,
          episodeFileId: 1020,
          seasonNumber: 1,
          episodeNumber: 2,
          title: 'Signals in the Titan Fog',
          path: '/media/anime/Starlight/Season 01/Starlight.S01E02.mkv'
        }
      ]
    })

    // Clear selection
    await userEvent.click(screen.getByRole('button', { name: 'Clear' }))
    expect((translateSelectedBtn as HTMLButtonElement).disabled).toBe(true)
  })

  it('disables selection and actions for fileMissing episodes and shows Settings → Integrations link', async () => {
    const detail = makeDetail({
      episodes: [
        makeEpisode({
          id: 201,
          seasonNumber: 1,
          episodeNumber: 1,
          title: 'Existing Episode'
        }),
        makeEpisode({
          id: 202,
          seasonNumber: 1,
          episodeNumber: 2,
          title: 'Unmapped Episode',
          path: '/tv/Starlight/Season 01/Starlight.S01E02.mkv',
          fileMissing: true,
          subtitles: [{ source: 'embedded', language: 'en', forced: false, sdh: false }]
        })
      ]
    })
    setup({ detailResponse: () => ok(detail) })

    await screen.findByText('Unmapped Episode')

    expect(screen.getByText('File not found on this computer')).toBeTruthy()
    expect(screen.getByText('/tv/Starlight/Season 01/Starlight.S01E02.mkv')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Settings → Integrations' })).toBeTruthy()

    const missingCheckbox = screen.getByRole('checkbox', {
      name: 'S01E02 Unmapped Episode'
    }) as HTMLButtonElement
    expect(missingCheckbox.disabled).toBe(true)

    // Season "select all" only selects the existing episode (1 episode selected)
    await userEvent.click(screen.getByRole('checkbox', { name: 'Select all episodes in Season 1' }))
    expect(screen.getByText(/episode selected/)).toBeTruthy()
    expect(missingCheckbox.getAttribute('aria-checked')).toBe('false')

    // Missing episode has only 1 Translate button on the whole screen (for ep 201, not ep 202)
    expect(screen.getAllByRole('button', { name: 'Translate' })).toHaveLength(1)

    // Subtitle chip inside the missing episode row is disabled
    const missingRow = missingCheckbox.closest('[data-episode-id="202"]') as HTMLElement
    const chip = within(missingRow).getByRole('button', { name: /en/ }) as HTMLButtonElement
    expect(chip.disabled).toBe(true)
  })

  it('highlights target and forced subtitle tags, invokes loose and probing embedded tag callbacks, and shows active jobs', async () => {
    let resolveProbe!: () => void
    const onWizardEntry: LibraryWizardEntryHandler = vi.fn((req) => {
      if (req.kind === 'series-subtitle' && req.subtitle.source === 'embedded') {
        return new Promise<void>((resolve) => {
          resolveProbe = resolve
        })
      }
      return undefined
    })

    const detail = makeDetail({
      episodes: [
        makeEpisode({
          id: 101,
          seasonNumber: 1,
          episodeNumber: 1,
          title: 'Covered Episode',
          covered: true,
          subtitles: [
            { source: 'embedded', language: 'en', forced: false, sdh: false },
            {
              source: 'external',
              language: 'pt-BR',
              forced: false,
              sdh: false,
              format: 'srt',
              path: '/media/anime/Starlight/Season 01/Starlight.S01E01.pt-BR.srt'
            }
          ]
        }),
        makeEpisode({
          id: 102,
          seasonNumber: 1,
          episodeNumber: 2,
          title: 'Forced Only Episode',
          covered: false,
          subtitles: [
            { source: 'embedded', language: 'pt-BR', forced: true, sdh: false },
            { source: 'embedded', language: 'ja', forced: false, sdh: false }
          ]
        })
      ]
    })

    setup({
      detailResponse: () => ok(detail),
      onWizardEntry,
      jobs: [
        job('job-run-1', '/media/anime/Starlight/Season 01/Starlight.S01E01.mkv', 'running', {
          step: 'translate',
          translation: { done: 32, total: 50, cached: 0 }
        })
      ]
    })

    await screen.findByText('Covered Episode')

    // Active job badge + View in queue link on episode 101
    expect(screen.getByText('Translating · 64%')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'View in queue' })).toBeTruthy()

    // Target non-forced tag uses primary highlight; forced tag uses warning style and says "forced"
    const row101 = document.querySelector('[data-episode-id="101"]') as HTMLElement
    const targetChip = within(row101).getByRole('button', { name: /pt-BR.*loose \.srt/ })
    expect(targetChip.className).toContain('bg-primary-soft')

    const row102 = document.querySelector('[data-episode-id="102"]') as HTMLElement
    const forcedChip = within(row102).getByRole('button', { name: /pt-BR.*embedded.*forced/ })
    expect(forcedChip.className).toContain('text-warning')

    // Click loose tag → calls callback immediately
    await userEvent.click(targetChip)
    expect(onWizardEntry).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'series-subtitle',
        subtitle: expect.objectContaining({ source: 'external', language: 'pt-BR', format: 'srt' })
      })
    )

    // Click embedded tag → enters probing state while Promise is pending
    const jaChip = within(row102).getByRole('button', { name: /ja.*embedded/ })
    await userEvent.click(jaChip)
    expect(await within(row102).findByText('Reading the video…')).toBeTruthy()
    expect(
      (within(row102).getByRole('button', { name: /Reading the video/ }) as HTMLButtonElement)
        .disabled
    ).toBe(true)

    resolveProbe()
    await waitFor(() => expect(within(row102).queryByText('Reading the video…')).toBeNull())
  })

  it('shows error state with Retry and disabled state with Settings link, and supports route rendering', async () => {
    let calls = 0
    setup({
      useAppRouter: true,
      detailResponse: () => {
        calls++
        if (calls === 1) {
          return Promise.resolve({
            ok: false,
            error: { code: 'SONARR_UNREACHABLE', message: 'timeout' }
          })
        }
        return ok(makeDetail())
      }
    })

    expect(
      await screen.findByRole('heading', { name: 'Could not load series from Sonarr' })
    ).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('heading', { name: 'Starlight Courier' })).toBeTruthy()

    cleanup()
    setup({ sonarrEnabled: false })
    expect(await screen.findByRole('heading', { name: 'Sonarr is off' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Settings → Integrations' })).toBeTruthy()
  })

  it('virtualizes a 500-episode series and updates the window on scroll without mounting all rows', async () => {
    const episodes = Array.from({ length: 500 }, (_, i) =>
      makeEpisode({
        id: i + 1,
        seasonNumber: 1,
        episodeNumber: i + 1,
        title: `Long Run Episode ${String(i + 1).padStart(3, '0')}`
      })
    )

    setup({
      detailResponse: () => ok(makeDetail({ episodes }))
    })

    expect(await screen.findByText('Long Run Episode 001')).toBeTruthy()
    const mountedRows = document.querySelectorAll('[data-episode-id]')
    expect(mountedRows.length).toBeLessThan(35)
    expect(screen.queryByText('Long Run Episode 300')).toBeNull()

    const main = screen.getByRole('main')
    Object.defineProperty(main, 'clientHeight', { value: 640, configurable: true })
    main.scrollTop = 19200 // ~300 * 64
    fireEvent.scroll(main)

    expect(await screen.findByText('Long Run Episode 305')).toBeTruthy()
    expect(screen.queryByText('Long Run Episode 001')).toBeNull()
  })

  it('uses a responsive header grid for full-width coverage/synopsis on mobile and taller subtitle tag touch targets', async () => {
    setup()

    const heading = await screen.findByRole('heading', { name: 'Starlight Courier' })
    const headerSection = heading.closest('section')!
    expect(headerSection.className).toContain('grid-cols-[auto_minmax(0,1fr)]')

    const synopsis = screen.getByText(
      'A young courier inherits the night run of the starlight express.'
    )
    const bodyCol = synopsis.closest('div.col-span-2')
    expect(bodyCol).toBeTruthy()
    expect(bodyCol!.className).toContain('sm:col-span-1')
    expect(bodyCol!.className).toContain('sm:col-start-2')

    await userEvent.click(screen.getByRole('button', { name: /Season 1/ }))
    const row101 = document.querySelector('[data-episode-id="101"]') as HTMLElement
    const chip = within(row101).getByRole('button', { name: /pt-BR.*loose \.srt/ })
    expect(chip.className).toContain('py-1.5')
    expect(chip.className).toContain('sm:py-0.5')
    expect(chip.className).toContain('min-h-9')
    expect(chip.className).toContain('sm:min-h-0')
  })
})
