// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import {
  createMemoryHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  Outlet
} from '@tanstack/react-router'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IntegrationState, Job, RadarrMovieDetail, SidecarReport } from '@shared/ipc-contract'
import { App } from '@renderer/app/app'
import { createAppRouter, type RouterContext } from '@renderer/app/router'
import { AppShell } from '@renderer/components/layout/app-shell'
import type { LibraryWizardEntryHandler } from '@renderer/lib/library-wizard-entry'
import { installFakeApi, ok, type FakeApi } from '@renderer/test/fake-api'
import { onboardedSettings } from '@renderer/test/fixtures'
import { MovieDetailPage } from './movie-detail-page'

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

function makeMovieDetail(over: Partial<RadarrMovieDetail> = {}): RadarrMovieDetail {
  return {
    movie: {
      id: 108,
      title: 'Orbital Drift',
      year: 2024,
      tmdbId: 904112,
      imdbId: 'tt9041120',
      hasFile: true,
      path: '/media/movies/Orbital Drift (2024)',
      filePath: '/media/movies/Orbital Drift (2024)/Orbital.Drift.2024.1080p.BluRay.x265.mkv',
      audioLanguage: 'ja, en',
      overview:
        'After a cargo docking failure, an orbital engineer and a tug pilot must cross a debris belt.',
      added: '2026-11-01T00:00:00.000Z',
      posterUrl: 'bakasub-media://radarr/108/poster',
      backdropUrl: 'bakasub-media://radarr/108/fanart',
      targetLang: 'pt-BR',
      ...over.movie
    },
    targetLang: over.targetLang !== undefined ? over.targetLang : 'pt-BR',
    coverage: over.coverage ?? {
      state: 'ready',
      covered: true,
      fileMissing: false,
      subtitles: [
        { source: 'embedded', language: 'ja', forced: false, sdh: false },
        { source: 'embedded', language: 'en', forced: false, sdh: false },
        {
          source: 'external',
          language: 'pt-BR',
          forced: false,
          sdh: false,
          format: 'srt',
          path: '/media/movies/Orbital Drift (2024)/Orbital.Drift.2024.1080p.BluRay.x265.pt-BR.srt'
        }
      ],
      warnings: []
    }
  }
}

interface SetupOptions {
  radarrEnabled?: boolean
  jobs?: Job[]
  detailResponse?: (input: {
    movieId: number
    targetLang?: string
    refresh?: boolean
  }) => ReturnType<typeof ok<RadarrMovieDetail>>
  onWizardEntry?: LibraryWizardEntryHandler
  useAppRouter?: boolean
}

function setup(opts: SetupOptions = {}): {
  fake: FakeApi
  onWizardEntry: ReturnType<typeof vi.fn<LibraryWizardEntryHandler>>
} {
  const radarrEnabled = opts.radarrEnabled ?? true
  const radarrState: IntegrationState = {
    enabled: radarrEnabled,
    url: radarrEnabled ? 'http://radarr:7878' : '',
    pathMappings: [],
    hasKey: radarrEnabled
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
          id === 'radarr'
            ? radarrState
            : { enabled: false, url: '', pathMappings: [], hasKey: false }
        ),
      radarrFolders: () => ok([]),
      radarrTags: () => ok([]),
      lastAttempt: () => ok(null)
    },
    library: {
      radarrMovies: () => ok({ targetLang: 'pt-BR', items: [], computing: false, pendingCount: 0 }),
      radarrMovieDetail: opts.detailResponse ?? (() => ok(makeMovieDetail()))
    }
  })

  const onWizardEntry = vi.fn<LibraryWizardEntryHandler>(opts.onWizardEntry ?? (() => undefined))
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })

  if (opts.useAppRouter) {
    const router = createAppRouter({
      queryClient,
      history: createMemoryHistory({ initialEntries: ['/movies/108'] })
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
      path: '/movies/$movieId',
      component: () => <MovieDetailPage onWizardEntry={onWizardEntry} />
    })
    const moviesRoute = createRoute({
      getParentRoute: () => shellRoute,
      path: '/movies',
      component: () => <div>Movies list</div>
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
      shellRoute.addChildren([detailRoute, moviesRoute, queueRoute, settingsRoute])
    ])
    const router = createRouter({
      routeTree,
      context: { queryClient },
      history: createMemoryHistory({ initialEntries: ['/movies/108'] })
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

describe('MovieDetailPage', () => {
  it('renders header metadata, poster, backdrop, synopsis, coverage, and movie file row', async () => {
    const { onWizardEntry } = setup()

    expect(await screen.findByRole('heading', { name: 'Orbital Drift' })).toBeTruthy()
    expect(screen.getByText('2024')).toBeTruthy()
    expect(screen.getByText('Radarr')).toBeTruthy()
    expect(screen.getByText('Has Brazilian Portuguese subtitle')).toBeTruthy()
    expect(
      screen.getByText(
        'After a cargo docking failure, an orbital engineer and a tug pilot must cross a debris belt.'
      )
    ).toBeTruthy()

    const poster = screen.getByRole('img', { name: 'Orbital Drift' }) as HTMLImageElement
    expect(poster.getAttribute('src')).toBe('bakasub-media://radarr/108/poster')

    const backdropImg = document.querySelector(
      'img[src="bakasub-media://radarr/108/fanart"]'
    ) as HTMLImageElement | null
    expect(backdropImg).toBeTruthy()

    expect(screen.getByRole('heading', { name: 'Movie file' })).toBeTruthy()
    const row = document.querySelector('[data-movie-id="108"]') as HTMLElement
    expect(within(row).getByText('ja, en')).toBeTruthy()

    const translateBtn = within(row).getByRole('button', { name: 'Translate' })
    await userEvent.click(translateBtn)
    expect(onWizardEntry).toHaveBeenCalledTimes(1)
    expect(onWizardEntry).toHaveBeenCalledWith({
      kind: 'movie-file',
      movie: {
        kind: 'movie',
        movieId: 108,
        title: 'Orbital Drift',
        year: 2024,
        tmdbId: 904112,
        imdbId: 'tt9041120',
        targetLang: 'pt-BR',
        path: '/media/movies/Orbital Drift (2024)',
        filePath: '/media/movies/Orbital Drift (2024)/Orbital.Drift.2024.1080p.BluRay.x265.mkv'
      }
    })
  })

  it('highlights target and forced subtitle tags, invokes loose and probing embedded tag callbacks, and shows active job', async () => {
    let resolveProbe!: () => void
    const onWizardEntry: LibraryWizardEntryHandler = vi.fn((req) => {
      if (req.kind === 'movie-subtitle' && req.subtitle.source === 'embedded') {
        return new Promise<void>((resolve) => {
          resolveProbe = resolve
        })
      }
      return undefined
    })

    const detail = makeMovieDetail({
      coverage: {
        state: 'ready',
        covered: false,
        fileMissing: false,
        subtitles: [
          { source: 'embedded', language: 'ja', forced: false, sdh: false },
          { source: 'embedded', language: 'pt-BR', forced: true, sdh: false },
          {
            source: 'external',
            language: 'es',
            forced: false,
            sdh: false,
            format: 'srt',
            path: '/media/movies/Orbital Drift (2024)/Orbital.Drift.2024.1080p.BluRay.x265.es.srt'
          }
        ],
        warnings: []
      }
    })

    setup({
      detailResponse: () => ok(detail),
      onWizardEntry,
      jobs: [
        job(
          'job-movie-1',
          '/media/movies/Orbital Drift (2024)/Orbital.Drift.2024.1080p.BluRay.x265.mkv',
          'running',
          {
            step: 'translate',
            translation: { done: 32, total: 50, cached: 0 }
          }
        )
      ]
    })

    await screen.findByText('Missing full Brazilian Portuguese subtitle')
    expect(screen.getByText('forced only')).toBeTruthy()
    expect(screen.getByText('Translating · 64%')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'View in queue' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Translate' })).toBeNull()

    const row = document.querySelector('[data-movie-id="108"]') as HTMLElement
    const forcedChip = within(row).getByRole('button', { name: /pt-BR.*embedded.*forced/ })
    expect(forcedChip.className).toContain('text-warning')

    const looseChip = within(row).getByRole('button', { name: /es.*loose \.srt/ })
    await userEvent.click(looseChip)
    expect(onWizardEntry).toHaveBeenCalledWith({
      kind: 'movie-subtitle',
      movie: expect.objectContaining({ kind: 'movie', movieId: 108 }),
      subtitle: expect.objectContaining({ source: 'external', language: 'es', format: 'srt' })
    })

    const embeddedChip = within(row).getByRole('button', { name: /ja.*embedded/ })
    await userEvent.click(embeddedChip)
    expect(await within(row).findByText('Reading the video…')).toBeTruthy()
    expect(
      (within(row).getByRole('button', { name: /Reading the video/ }) as HTMLButtonElement).disabled
    ).toBe(true)

    resolveProbe()
    await waitFor(() => expect(within(row).queryByText('Reading the video…')).toBeNull())

    cleanup()
    const coveredDetail = makeMovieDetail()
    setup({ detailResponse: () => ok(coveredDetail) })
    await screen.findByText('Has Brazilian Portuguese subtitle')
    const coveredRow = document.querySelector('[data-movie-id="108"]') as HTMLElement
    const targetChip = within(coveredRow).getByRole('button', { name: /pt-BR.*loose \.srt/ })
    expect(targetChip.className).toContain('bg-primary-soft')
  })

  it('shows file not found banner, disables subtitle tags, and hides Translate when fileMissing is true', async () => {
    const detail = makeMovieDetail({
      movie: {
        id: 108,
        title: 'Orbital Drift',
        year: 2024,
        tmdbId: 904112,
        imdbId: 'tt9041120',
        hasFile: true,
        path: '/movies/Orbital Drift (2024)',
        filePath: '/movies/Orbital Drift (2024)/Orbital.Drift.2024.mkv',
        audioLanguage: 'en',
        overview: null,
        added: null,
        posterUrl: null,
        backdropUrl: null
      },
      coverage: {
        state: 'ready',
        covered: false,
        fileMissing: true,
        subtitles: [{ source: 'embedded', language: 'en', forced: false, sdh: false }],
        warnings: []
      }
    })
    setup({ detailResponse: () => ok(detail) })

    await screen.findByText('File not found on this computer')
    expect(
      screen.getByText('The path returned by Radarr does not exist. Fix the path mapping.')
    ).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Settings → Integrations' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Translate' })).toBeNull()

    const row = document.querySelector('[data-movie-id="108"]') as HTMLElement
    const chip = within(row).getByRole('button', { name: /en.*embedded/ }) as HTMLButtonElement
    expect(chip.disabled).toBe(true)
  })

  it('shows error state with Retry, disabled state with Settings link, no-file state, and supports app router', async () => {
    let calls = 0
    setup({
      useAppRouter: true,
      detailResponse: () => {
        calls++
        if (calls === 1) {
          return Promise.resolve({
            ok: false,
            error: { code: 'RADARR_UNREACHABLE', message: 'timeout' }
          })
        }
        return ok(makeMovieDetail())
      }
    })

    expect(
      await screen.findByRole('heading', { name: 'Could not load movie from Radarr' })
    ).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByRole('heading', { name: 'Orbital Drift' })).toBeTruthy()

    cleanup()
    setup({ radarrEnabled: false })
    expect(await screen.findByRole('heading', { name: 'Radarr is off' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Settings → Integrations' })).toBeTruthy()

    cleanup()
    setup({
      detailResponse: () =>
        ok(
          makeMovieDetail({
            movie: {
              id: 108,
              title: 'Orbital Drift',
              year: 2024,
              tmdbId: 904112,
              imdbId: 'tt9041120',
              hasFile: false,
              path: '/media/movies/Orbital Drift (2024)',
              filePath: null,
              audioLanguage: null,
              overview: null,
              added: null,
              posterUrl: null,
              backdropUrl: null
            },
            coverage: { state: 'no-file' }
          })
        )
    })
    expect(await screen.findByRole('heading', { name: 'No movie file' })).toBeTruthy()
  })

  it('places movie coverage and synopsis in a full-width mobile grid row and enlarges subtitle tag targets on narrow viewports', async () => {
    setup()

    const heading = await screen.findByRole('heading', { name: 'Orbital Drift' })
    const headerSection = heading.closest('section')!
    expect(headerSection.className).toContain('grid-cols-[auto_minmax(0,1fr)]')

    const coverage = screen.getByText('Has Brazilian Portuguese subtitle')
    const bodyCol = coverage.closest('div.col-span-2')
    expect(bodyCol).toBeTruthy()
    expect(bodyCol!.className).toContain('sm:col-span-1')
    expect(bodyCol!.className).toContain('sm:col-start-2')

    const row = document.querySelector('[data-movie-id="108"]') as HTMLElement
    const chip = within(row).getByRole('button', { name: /pt-BR.*loose \.srt/ })
    expect(chip.className).toContain('py-1.5')
    expect(chip.className).toContain('sm:py-0.5')
    expect(chip.className).toContain('min-h-9')
    expect(chip.className).toContain('sm:min-h-0')
  })
})
