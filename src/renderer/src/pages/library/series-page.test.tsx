// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  IntegrationState,
  Job,
  SidecarReport,
  SonarrLibraryListRequest,
  SonarrLibraryListResponse,
  SonarrLibrarySeriesItem
} from '@shared/ipc-contract'
import { App } from '@renderer/app/app'
import { createAppRouter } from '@renderer/app/router'
import { onboardedSettings } from '@renderer/test/fixtures'
import { installFakeApi, ok, type FakeApi } from '@renderer/test/fake-api'

const sidecarOk: SidecarReport = {
  checkedAt: '',
  manifestUpdatedAt: '',
  offline: false,
  installDir: '',
  tools: [],
  ready: true
}

const job = (id: string, source: string, status: Job['status']): Job => ({
  id,
  kind: 'pipeline',
  batchId: null,
  status,
  step: null,
  source,
  progress: { step: null },
  result: null,
  error: null,
  attempt: 1,
  createdAt: '2026-12-01T10:00:00.000Z',
  updatedAt: '2026-12-01T10:00:00.000Z',
  startedAt: null,
  finishedAt: null
})

function seriesItem(
  over: Partial<SonarrLibrarySeriesItem> & { id: number; title: string }
): SonarrLibrarySeriesItem {
  return {
    year: 2023,
    tmdbId: null,
    tvdbId: null,
    imdbId: null,
    path: `/media/series/${over.title}`,
    audioLanguage: 'ja',
    status: 'continuing',
    overview: null,
    added: '2026-11-01T00:00:00.000Z',
    posterUrl: null,
    backdropUrl: null,
    targetLang: 'pt-BR',
    coverage: { state: 'ready', covered: 12, total: 12, missingFiles: 0, warningsCount: 0 },
    ...over
  }
}

interface SetupOptions {
  sonarrEnabled?: boolean
  jobs?: Job[]
  seriesResponse?: () => ReturnType<typeof ok<SonarrLibraryListResponse>>
  prioritize?: (ids: number[]) => ReturnType<typeof ok<{ queued: number }>>
  targetLangs?: string[]
}

function setup(opts: SetupOptions = {}): {
  fake: FakeApi
  router: ReturnType<typeof createAppRouter>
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
      get: () =>
        ok({
          ...onboardedSettings,
          'translation.targetLangs': opts.targetLangs ?? ['pt-BR', 'en', 'es']
        })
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
      sonarrSeries:
        opts.seriesResponse ??
        (() => ok({ targetLang: 'pt-BR', items: [], computing: false, pendingCount: 0 })),
      sonarrPrioritize: opts.prioritize ?? (() => ok({ queued: 0 }))
    }
  })

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: ['/series'] })
  })
  render(<App queryClient={queryClient} router={router} />)
  return { fake, router }
}

afterEach(cleanup)

describe('SeriesPage', () => {
  it('hides Series entry in sidebar and shows disabled state with link to Settings → Integrations when Sonarr is off', async () => {
    setup({ sonarrEnabled: false })
    expect(await screen.findByRole('heading', { name: 'Sonarr is off' })).toBeTruthy()
    const nav = screen.getByRole('navigation', { name: 'Navigation' })
    expect(within(nav).queryByRole('link', { name: 'Series' })).toBeNull()

    await userEvent.click(screen.getByRole('link', { name: 'Settings → Integrations' }))
    expect(await screen.findByRole('tab', { name: 'Integrations' })).toBeTruthy()
    expect((await screen.findByRole('tab', { name: 'Sonarr' })).getAttribute('aria-selected')).toBe(
      'true'
    )
  })

  it('shows error state with Retry and Settings link when Sonarr is unreachable', async () => {
    let calls = 0
    setup({
      seriesResponse: () => {
        calls++
        if (calls === 1) {
          return Promise.resolve({
            ok: false,
            error: { code: 'SONARR_UNREACHABLE', message: 'connect ECONNREFUSED' }
          })
        }
        return ok({
          targetLang: 'pt-BR',
          items: [seriesItem({ id: 1, title: 'Frieren' })],
          computing: false,
          pendingCount: 0
        })
      }
    })

    expect(await screen.findByRole('heading', { name: 'Could not reach Sonarr' })).toBeTruthy()
    expect(
      screen.getByText(
        'Could not reach the Sonarr server. Check the URL and whether it is running.'
      )
    ).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Settings → Integrations' })).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Frieren')).toBeTruthy()
  })

  it.each([401, 403])(
    'replaces pending rows with the Sonarr error and Settings link when warmup gets %i',
    async (status) => {
      let rejected = false
      const { fake } = setup({
        seriesResponse: () =>
          rejected
            ? Promise.resolve({
                ok: false,
                error: {
                  code: 'SONARR_AUTH',
                  message: `Sonarr rejected API key (${status}) on GET /api/v3/episode`
                }
              })
            : ok({
                targetLang: 'pt-BR',
                items: [
                  seriesItem({ id: 1, title: 'Frieren', coverage: { state: 'pending' } }),
                  seriesItem({ id: 2, title: 'Dungeon Meshi', coverage: { state: 'pending' } })
                ],
                computing: true,
                pendingCount: 2
              })
      })

      expect(await screen.findByText('Frieren')).toBeTruthy()
      expect(screen.getAllByText('Checking…')).toHaveLength(2)

      // The worker hit the fatal error: backend dropped the cached list and replays the error.
      rejected = true
      fake.emit('library:coverage-updated', { service: 'sonarr', ids: [], invalidated: true })

      expect(
        await screen.findByText('Sonarr rejected the API key. Check it in Settings → Integrations.')
      ).toBeTruthy()
      expect(screen.getByRole('link', { name: 'Settings → Integrations' })).toBeTruthy()
      expect(screen.queryByText('Frieren')).toBeNull()
      expect(screen.queryByText('Checking…')).toBeNull()
    }
  )

  it('never shows "Checking…" for pending rows once nothing is computing', async () => {
    setup({
      seriesResponse: () =>
        ok({
          targetLang: 'pt-BR',
          items: [
            seriesItem({ id: 1, title: 'Frieren' }),
            seriesItem({ id: 2, title: 'Dungeon Meshi', coverage: { state: 'pending' } })
          ],
          computing: false,
          pendingCount: 1
        })
    })

    expect(await screen.findByText('Dungeon Meshi')).toBeTruthy()
    expect(screen.queryByText('Checking…')).toBeNull()
    expect(screen.queryByText(/Checking coverage/)).toBeNull()
    expect(screen.getByTitle('Not checked. Refresh to try again.').textContent).toBe('—')
  })

  it('shows active job badges, prioritizes pending visible rows, and updates coverage on library:coverage-updated', async () => {
    const prioritize = vi.fn(() => ok({ queued: 1 }))
    let pendingState: 'pending' | 'ready' = 'pending'

    const { fake } = setup({
      jobs: [
        job('j1', '/media/series/Frieren/Season 01/ep01.mkv', 'running'),
        job('j2', '/media/series/Dungeon Meshi/ep01.mkv', 'queued')
      ],
      prioritize,
      seriesResponse: () =>
        ok({
          targetLang: 'pt-BR',
          items: [
            seriesItem({
              id: 1,
              title: 'Frieren',
              coverage: {
                state: 'ready',
                covered: 28,
                total: 28,
                missingFiles: 0,
                warningsCount: 0
              }
            }),
            seriesItem({
              id: 2,
              title: 'Dungeon Meshi',
              coverage:
                pendingState === 'pending'
                  ? { state: 'pending' }
                  : { state: 'ready', covered: 10, total: 24, missingFiles: 0, warningsCount: 0 }
            })
          ],
          computing: pendingState === 'pending',
          pendingCount: pendingState === 'pending' ? 1 : 0
        })
    })

    expect(await screen.findByText('Frieren')).toBeTruthy()
    expect(screen.getByText('Translating')).toBeTruthy()
    expect(screen.getByText('Queued')).toBeTruthy()
    expect(screen.getByText('Checking…')).toBeTruthy()
    expect(screen.getByText('Checking coverage: 1/2')).toBeTruthy()

    await waitFor(() => expect(prioritize).toHaveBeenCalledWith([2]))

    pendingState = 'ready'
    fake.emit('library:coverage-updated', { service: 'sonarr', ids: [2] })
    expect(await screen.findByText('10/24')).toBeTruthy()
  })

  it('ignores pending series in the Incomplete filter until coverage arrives', async () => {
    let resolved = false
    const { fake } = setup({
      seriesResponse: () =>
        ok({
          targetLang: 'pt-BR',
          items: [
            seriesItem({
              id: 1,
              title: 'Complete Show',
              coverage: {
                state: 'ready',
                covered: 12,
                total: 12,
                missingFiles: 0,
                warningsCount: 0
              }
            }),
            seriesItem({
              id: 2,
              title: 'Incomplete Show',
              coverage: { state: 'ready', covered: 4, total: 12, missingFiles: 0, warningsCount: 0 }
            }),
            seriesItem({
              id: 3,
              title: 'Pending Show',
              coverage: resolved
                ? { state: 'ready', covered: 0, total: 10, missingFiles: 0, warningsCount: 0 }
                : { state: 'pending' }
            }),
            seriesItem({
              id: 4,
              title: 'No Files Show',
              coverage: { state: 'ready', covered: 0, total: 0, missingFiles: 0, warningsCount: 0 }
            })
          ],
          computing: !resolved,
          pendingCount: resolved ? 0 : 1
        })
    })

    expect(await screen.findByText('Complete Show')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /Incomplete/ }))

    expect(screen.getByText('Incomplete Show')).toBeTruthy()
    expect(screen.queryByText('Complete Show')).toBeNull()
    expect(screen.queryByText('Pending Show')).toBeNull()
    expect(screen.queryByText('No Files Show')).toBeNull()

    resolved = true
    fake.emit('library:coverage-updated', { service: 'sonarr', ids: [3] })
    expect(await screen.findByText('Pending Show')).toBeTruthy()
  })

  it('filters by search, sorts by title/year/added with direction toggle, refreshes, and navigates to detail', async () => {
    const requests: (SonarrLibraryListRequest | void)[] = []
    const { router } = setup({
      seriesResponse: ((input?: SonarrLibraryListRequest) => {
        requests.push(input)
        return ok({
          targetLang: input?.targetLang ?? 'pt-BR',
          items: [
            seriesItem({
              id: 1,
              title: 'Beta',
              year: 2020,
              added: '2026-01-01T00:00:00.000Z'
            }),
            seriesItem({
              id: 2,
              title: 'Alpha',
              year: 2024,
              added: '2026-03-01T00:00:00.000Z'
            }),
            seriesItem({
              id: 3,
              title: 'Gamma',
              year: 2018,
              added: '2026-02-01T00:00:00.000Z'
            })
          ],
          computing: false,
          pendingCount: 0
        })
      }) as () => ReturnType<typeof ok<SonarrLibraryListResponse>>
    })

    const rowTitles = (): string[] =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map((r) => within(r).getAllByRole('cell')[0].textContent ?? '')

    await screen.findByText('Alpha')
    expect(rowTitles()).toEqual(['Alpha', 'Beta', 'Gamma'])

    // Toggle descending on Title
    await userEvent.click(screen.getByRole('button', { name: 'Ascending' }))
    expect(rowTitles()).toEqual(['Gamma', 'Beta', 'Alpha'])

    // Switch sort field to Year (still desc: 2024, 2020, 2018)
    await userEvent.click(screen.getByRole('combobox', { name: 'Sort by' }))
    await userEvent.click(screen.getByRole('option', { name: 'Year' }))
    expect(rowTitles()).toEqual(['Alpha', 'Beta', 'Gamma'])

    // Switch sort field to Added (still desc: Alpha 2026-03, Gamma 2026-02, Beta 2026-01)
    await userEvent.click(screen.getByRole('combobox', { name: 'Sort by' }))
    await userEvent.click(screen.getByRole('option', { name: 'Added' }))
    expect(rowTitles()).toEqual(['Alpha', 'Gamma', 'Beta'])

    // Target language override sends targetLang to library:sonarr-series
    await userEvent.click(screen.getByRole('combobox', { name: 'Target language' }))
    await userEvent.click(screen.getByRole('option', { name: 'Target: en' }))
    await waitFor(() => expect(requests.some((r) => r?.targetLang === 'en')).toBe(true))

    // Search filter + clear
    const searchInput = screen.getByRole('textbox', { name: 'Search by title' })
    await userEvent.type(searchInput, 'bet')
    expect(rowTitles()).toEqual(['Beta'])
    await userEvent.click(screen.getByRole('button', { name: 'Clear search' }))
    expect(rowTitles()).toHaveLength(3)

    // Refresh calls with refresh: true
    await userEvent.click(screen.getByRole('button', { name: 'Refresh' }))
    await waitFor(() => expect(requests.some((r) => r?.refresh === true)).toBe(true))

    // Clicking a row navigates to /series/$seriesId
    await userEvent.click(screen.getByText('Beta'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/series/1'))
  })

  it('virtualizes 1,000 series without mounting all rows and updates window on scroll', async () => {
    const items = Array.from({ length: 1000 }, (_, i) =>
      seriesItem({
        id: i + 1,
        title: `Series ${String(i + 1).padStart(4, '0')}`
      })
    )

    setup({
      seriesResponse: () => ok({ targetLang: 'pt-BR', items, computing: false, pendingCount: 0 })
    })

    expect(await screen.findByText('Series 0001')).toBeTruthy()
    expect(screen.getByText('1,000 series')).toBeTruthy()

    const table = screen.getByRole('table', { name: 'Series' })
    // 1 header row + visible window (~14 + 8 overscan = 22 rows), never 1,000 rows
    const initialRows = within(table).getAllByRole('row')
    expect(initialRows.length).toBeLessThan(40)
    expect(screen.queryByText('Series 0500')).toBeNull()

    const rowgroup = within(table).getAllByRole('rowgroup')[1]
    expect(rowgroup.style.height).toBe('44000px')

    // Scroll down to ~500th row (500 * 44 = 22000px)
    Object.defineProperty(table, 'clientHeight', { value: 600, configurable: true })
    table.scrollTop = 22000
    fireEvent.scroll(table)

    expect(await screen.findByText('Series 0505')).toBeTruthy()
    expect(screen.queryByText('Series 0001')).toBeNull()
  })

  it('uses responsive full-width search and aligned sort/filter controls on narrow viewports', async () => {
    setup({
      seriesResponse: () =>
        ok({
          targetLang: 'pt-BR',
          items: [seriesItem({ id: 1, title: 'Frieren' })],
          computing: false,
          pendingCount: 0
        })
    })

    const searchInput = await screen.findByRole('textbox', { name: 'Search by title' })
    const searchWrapper = searchInput.parentElement!
    expect(searchWrapper.className).toContain('w-full')
    expect(searchWrapper.className).toContain('sm:min-w-[190px]')
    expect(searchWrapper.className).toContain('sm:max-w-[340px]')
    expect(searchWrapper.className).toContain('sm:flex-1')

    const sortTrigger = screen.getByRole('combobox', { name: 'Sort by' })
    const sortGroup = sortTrigger.parentElement!
    expect(sortGroup.className).toContain('w-full')
    expect(sortGroup.className).toContain('sm:ml-auto')
    expect(sortGroup.className).toContain('sm:w-auto')

    const incompleteBtn = screen.getByRole('button', { name: /Incomplete/ })
    expect(incompleteBtn.className).toContain('h-9')
    expect(incompleteBtn.className).toContain('sm:h-8')
  })
})
