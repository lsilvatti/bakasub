// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  IntegrationState,
  Job,
  RadarrLibraryListRequest,
  RadarrLibraryListResponse,
  RadarrLibraryMovieItem,
  SidecarReport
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

function movieItem(
  over: Partial<RadarrLibraryMovieItem> & { id: number; title: string }
): RadarrLibraryMovieItem {
  return {
    year: 2023,
    tmdbId: null,
    imdbId: null,
    hasFile: true,
    path: `/media/movies/${over.title}`,
    filePath: `/media/movies/${over.title}/${over.title}.mkv`,
    audioLanguage: 'ja',
    overview: null,
    added: '2026-11-01T00:00:00.000Z',
    posterUrl: null,
    backdropUrl: null,
    targetLang: 'pt-BR',
    coverage: {
      state: 'ready',
      covered: true,
      fileMissing: false,
      subtitles: [
        {
          source: 'external',
          language: 'pt-BR',
          forced: false,
          sdh: false,
          format: 'srt',
          path: `/media/movies/${over.title}/${over.title}.pt-BR.srt`
        }
      ],
      warnings: []
    },
    ...over
  }
}

interface SetupOptions {
  radarrEnabled?: boolean
  jobs?: Job[]
  moviesResponse?: () => ReturnType<typeof ok<RadarrLibraryListResponse>>
  prioritize?: (ids: number[]) => ReturnType<typeof ok<{ queued: number }>>
  targetLangs?: string[]
}

function setup(opts: SetupOptions = {}): {
  fake: FakeApi
  router: ReturnType<typeof createAppRouter>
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
      get: () =>
        ok({
          ...onboardedSettings,
          'translation.targetLangs': opts.targetLangs ?? ['pt-BR', 'en', 'es']
        })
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
      radarrMovies:
        opts.moviesResponse ??
        (() => ok({ targetLang: 'pt-BR', items: [], computing: false, pendingCount: 0 })),
      radarrPrioritize: opts.prioritize ?? (() => ok({ queued: 0 }))
    }
  })

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: ['/movies'] })
  })
  render(<App queryClient={queryClient} router={router} />)
  return { fake, router }
}

afterEach(cleanup)

describe('MoviesPage', () => {
  it('shows quiet "Not wanted" text with the Bazarr hint, and keeps it out of Incomplete', async () => {
    setup({
      moviesResponse: () =>
        ok({
          targetLang: 'pt-BR',
          items: [
            movieItem({
              id: 1,
              title: 'Brazilian Film',
              coverage: { state: 'not_wanted', fileMissing: false, subtitles: [], warnings: [] }
            }),
            movieItem({
              id: 2,
              title: 'Missing Film',
              coverage: {
                state: 'ready',
                covered: false,
                fileMissing: false,
                subtitles: [],
                warnings: []
              }
            })
          ],
          computing: false,
          pendingCount: 0
        })
    })
    const label = await screen.findByText('Not wanted')
    expect(label.getAttribute('title')).toBe(
      'Bazarr has no language set for this title. Change it in Bazarr.'
    )
    expect(label.textContent).not.toMatch(/[✓✗]/)
    expect(screen.getByText('Missing')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: /Incomplete/ }))
    await waitFor(() => expect(screen.queryByText('Brazilian Film')).toBeNull())
    expect(screen.getByText('Missing Film')).toBeTruthy()
  })

  it('hides Movies entry in sidebar and shows disabled state with link to Settings → Integrations when Radarr is off', async () => {
    setup({ radarrEnabled: false })
    expect(await screen.findByRole('heading', { name: 'Radarr is off' })).toBeTruthy()
    const nav = screen.getByRole('navigation', { name: 'Navigation' })
    expect(within(nav).queryByRole('link', { name: 'Movies' })).toBeNull()

    await userEvent.click(screen.getByRole('link', { name: 'Settings → Integrations' }))
    expect(await screen.findByRole('tab', { name: 'Integrations' })).toBeTruthy()
    expect((await screen.findByRole('tab', { name: 'Radarr' })).getAttribute('aria-selected')).toBe(
      'true'
    )
  })

  it('shows error state with Retry and Settings link when Radarr is unreachable', async () => {
    let calls = 0
    setup({
      moviesResponse: () => {
        calls++
        if (calls === 1) {
          return Promise.resolve({
            ok: false,
            error: { code: 'RADARR_UNREACHABLE', message: 'connect ECONNREFUSED' }
          })
        }
        return ok({
          targetLang: 'pt-BR',
          items: [movieItem({ id: 1, title: 'Spirited Away' })],
          computing: false,
          pendingCount: 0
        })
      }
    })

    expect(await screen.findByRole('heading', { name: 'Could not reach Radarr' })).toBeTruthy()
    expect(
      screen.getByText(
        'Could not reach the Radarr server. Check the URL and whether it is running.'
      )
    ).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Settings → Integrations' })).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Spirited Away')).toBeTruthy()
  })

  it('shows active job badges, subtitle chips with target highlight, prioritizes pending visible rows, and updates on library:coverage-updated', async () => {
    const prioritize = vi.fn(() => ok({ queued: 1 }))
    let pendingState: 'pending' | 'ready' = 'pending'

    const { fake } = setup({
      jobs: [
        job('j1', '/media/movies/Spirited Away/Spirited Away.mkv', 'running'),
        job('j2', '/media/movies/Your Name/Your Name.ja.ass', 'queued')
      ],
      prioritize,
      moviesResponse: () =>
        ok({
          targetLang: 'pt-BR',
          items: [
            movieItem({
              id: 1,
              title: 'Spirited Away',
              coverage: {
                state: 'ready',
                covered: true,
                fileMissing: false,
                subtitles: [
                  { source: 'embedded', language: 'en', forced: false, sdh: false },
                  {
                    source: 'external',
                    language: 'pt-BR',
                    forced: false,
                    sdh: false,
                    format: 'ass',
                    path: '/media/movies/Spirited Away/Spirited Away.pt-BR.ass'
                  },
                  { source: 'embedded', language: 'pt-BR', forced: true, sdh: false }
                ],
                warnings: []
              }
            }),
            movieItem({
              id: 2,
              title: 'Your Name',
              coverage:
                pendingState === 'pending'
                  ? { state: 'pending' }
                  : {
                      state: 'ready',
                      covered: false,
                      fileMissing: false,
                      subtitles: [
                        { source: 'embedded', language: 'ja', forced: false, sdh: false },
                        {
                          source: 'external',
                          language: 'pt-BR',
                          forced: true,
                          sdh: false,
                          format: 'srt',
                          path: '/media/movies/Your Name/Your Name.pt-BR.forced.srt'
                        }
                      ],
                      warnings: []
                    }
            })
          ],
          computing: pendingState === 'pending',
          pendingCount: pendingState === 'pending' ? 1 : 0
        })
    })

    expect(await screen.findByText('Spirited Away')).toBeTruthy()
    expect(screen.getByText('Translating')).toBeTruthy()
    expect(screen.getByText('Queued')).toBeTruthy()
    expect(screen.getByText('Has subtitle')).toBeTruthy()
    expect(screen.getByText('Checking…')).toBeTruthy()
    expect(screen.getByText('Checking coverage: 1/2')).toBeTruthy()

    const rows = screen.getAllByRole('row')
    const spiritedRow = rows[1]
    const targetChips = spiritedRow.querySelectorAll('[data-target-lang="true"]')
    expect(targetChips).toHaveLength(1)
    expect(targetChips[0].textContent).toContain('pt-BR')
    expect(targetChips[0].textContent).toContain('.ass')

    const forcedChips = spiritedRow.querySelectorAll('[data-forced="true"]')
    expect(forcedChips).toHaveLength(1)
    expect(forcedChips[0].getAttribute('data-target-lang')).toBeNull()

    await waitFor(() => expect(prioritize).toHaveBeenCalledWith([2]))

    pendingState = 'ready'
    fake.emit('library:coverage-updated', { service: 'radarr', ids: [2] })
    expect(await screen.findByText('Missing')).toBeTruthy()
  })

  it('truncates long subtitle lists with a +N chip while keeping target-language chip first', async () => {
    setup({
      moviesResponse: () =>
        ok({
          targetLang: 'pt-BR',
          items: [
            movieItem({
              id: 1,
              title: 'Many Tracks Movie',
              coverage: {
                state: 'ready',
                covered: true,
                fileMissing: false,
                subtitles: [
                  { source: 'embedded', language: 'en', forced: false, sdh: false },
                  { source: 'embedded', language: 'es', forced: false, sdh: false },
                  { source: 'embedded', language: 'fr', forced: false, sdh: false },
                  { source: 'embedded', language: 'de', forced: false, sdh: false },
                  {
                    source: 'external',
                    language: 'pt-BR',
                    forced: false,
                    sdh: false,
                    format: 'srt',
                    path: '/media/movies/Many Tracks Movie/Many Tracks Movie.pt-BR.srt'
                  },
                  { source: 'embedded', language: 'it', forced: true, sdh: false }
                ],
                warnings: []
              }
            })
          ],
          computing: false,
          pendingCount: 0
        })
    })

    expect(await screen.findByText('Many Tracks Movie')).toBeTruthy()
    const row = screen.getAllByRole('row')[1]
    expect(row.querySelectorAll('[data-target-lang="true"]')).toHaveLength(1)
    expect(within(row).getByText('+2')).toBeTruthy()
  })

  it('ignores pending and no-file movies in the Incomplete filter until coverage arrives', async () => {
    let resolved = false
    const { fake } = setup({
      moviesResponse: () =>
        ok({
          targetLang: 'pt-BR',
          items: [
            movieItem({
              id: 1,
              title: 'Covered Movie',
              coverage: {
                state: 'ready',
                covered: true,
                fileMissing: false,
                subtitles: [{ source: 'embedded', language: 'pt-BR', forced: false, sdh: false }],
                warnings: []
              }
            }),
            movieItem({
              id: 2,
              title: 'Missing Subtitle Movie',
              coverage: {
                state: 'ready',
                covered: false,
                fileMissing: false,
                subtitles: [{ source: 'embedded', language: 'en', forced: false, sdh: false }],
                warnings: []
              }
            }),
            movieItem({
              id: 3,
              title: 'Pending Movie',
              coverage: resolved
                ? {
                    state: 'ready',
                    covered: false,
                    fileMissing: true,
                    subtitles: [],
                    warnings: []
                  }
                : { state: 'pending' }
            }),
            movieItem({
              id: 4,
              title: 'No File Movie',
              hasFile: false,
              filePath: null,
              coverage: { state: 'no-file' }
            })
          ],
          computing: !resolved,
          pendingCount: resolved ? 0 : 1
        })
    })

    expect(await screen.findByText('Covered Movie')).toBeTruthy()
    expect(screen.getByText('No file')).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: /Incomplete/ }))

    expect(screen.getByText('Missing Subtitle Movie')).toBeTruthy()
    expect(screen.queryByText('Covered Movie')).toBeNull()
    expect(screen.queryByText('Pending Movie')).toBeNull()
    expect(screen.queryByText('No File Movie')).toBeNull()

    resolved = true
    fake.emit('library:coverage-updated', { service: 'radarr', ids: [3] })
    expect(await screen.findByText('Pending Movie')).toBeTruthy()
    expect(screen.getByText('File missing')).toBeTruthy()
  })

  it('filters by search, sorts by title/year/added with direction toggle, refreshes, and navigates to detail', async () => {
    const requests: (RadarrLibraryListRequest | void)[] = []
    const { router } = setup({
      moviesResponse: ((input?: RadarrLibraryListRequest) => {
        requests.push(input)
        return ok({
          targetLang: input?.targetLang ?? 'pt-BR',
          items: [
            movieItem({
              id: 1,
              title: 'Beta',
              year: 2020,
              added: '2026-01-01T00:00:00.000Z'
            }),
            movieItem({
              id: 2,
              title: 'Alpha',
              year: 2024,
              added: '2026-03-01T00:00:00.000Z'
            }),
            movieItem({
              id: 3,
              title: 'Gamma',
              year: 2018,
              added: '2026-02-01T00:00:00.000Z'
            })
          ],
          computing: false,
          pendingCount: 0
        })
      }) as () => ReturnType<typeof ok<RadarrLibraryListResponse>>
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

    // Target language override sends targetLang to library:radarr-movies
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

    // Clicking a row navigates to /movies/$movieId
    await userEvent.click(screen.getByText('Beta'))
    await waitFor(() => expect(router.state.location.pathname).toBe('/movies/1'))
  })

  it('virtualizes 2,000 movies without mounting all rows and updates window on scroll', async () => {
    const items = Array.from({ length: 2000 }, (_, i) =>
      movieItem({
        id: i + 1,
        title: `Movie ${String(i + 1).padStart(4, '0')}`
      })
    )

    setup({
      moviesResponse: () => ok({ targetLang: 'pt-BR', items, computing: false, pendingCount: 0 })
    })

    expect(await screen.findByText('Movie 0001')).toBeTruthy()
    expect(screen.getByText('2,000 movies')).toBeTruthy()

    const table = screen.getByRole('table', { name: 'Movies' })
    const initialRows = within(table).getAllByRole('row')
    expect(initialRows.length).toBeLessThan(40)
    expect(screen.queryByText('Movie 1500')).toBeNull()

    const rowgroup = within(table).getAllByRole('rowgroup')[1]
    expect(rowgroup.style.height).toBe('88000px')

    // Scroll down to ~1500th row (1500 * 44 = 66000px)
    Object.defineProperty(table, 'clientHeight', { value: 600, configurable: true })
    table.scrollTop = 66000
    fireEvent.scroll(table)

    expect(await screen.findByText('Movie 1505')).toBeTruthy()
    expect(screen.queryByText('Movie 0001')).toBeNull()
  })
})
