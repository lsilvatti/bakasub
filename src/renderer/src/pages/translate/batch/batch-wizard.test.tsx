// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  Batch,
  BatchCreateRequest,
  BatchPlan,
  Job,
  MediaIdentification,
  MediaRef,
  Preset,
  SubtitleTrackInfo
} from '@shared/ipc-contract'
import { App } from '@renderer/app/app'
import { createAppRouter } from '@renderer/app/router'
import { installFakeApi, ok } from '@renderer/test/fake-api'
import { onboardedSettings } from '@renderer/test/fixtures'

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

const track = (id: number, name: string): SubtitleTrackInfo => ({
  id,
  codecId: 'S_TEXT/ASS',
  format: 'ass',
  language: 'en',
  name,
  default: false,
  forced: false,
  eventCount: 300
})

const plan: BatchPlan = {
  kind: 'pipeline',
  root: '/anime',
  rejected: [],
  truncated: false,
  items: [
    {
      path: '/anime/Show - 01.mkv',
      relPath: 'Show - 01.mkv',
      tracks: [track(2, 'Full')],
      selected: [2]
    },
    {
      path: '/anime/Show - 02.mkv',
      relPath: 'Show - 02.mkv',
      tracks: [track(2, 'Full')],
      selected: [2]
    },
    {
      path: '/anime/Movie.2016.mkv',
      relPath: 'Movie.2016.mkv',
      tracks: [track(3, 'English')],
      selected: [3]
    },
    {
      path: '/anime/NCOP.mkv',
      relPath: 'NCOP.mkv',
      tracks: [],
      selected: [],
      skipped: 'no-subtitle-track'
    }
  ]
}

const identify = (name: string): MediaIdentification => {
  const series = name.startsWith('Show')
  const movie = name.startsWith('Movie')
  const ep = series ? Number(/(\d+)\.mkv$/.exec(name)![1]) : undefined
  const ref = series
    ? { id: 7, kind: 'series' as const }
    : movie
      ? { id: 9, kind: 'movie' as const }
      : null
  return {
    release: {
      title: series ? 'Show' : movie ? 'Movie' : 'NCOP',
      ...(ep ? { absoluteEpisode: ep } : {})
    },
    status: ref ? 'matched' : 'not-found',
    match: ref
      ? {
          provider: 'tmdb',
          ...ref,
          title: series ? 'The Show' : 'The Movie',
          genres: ['Animation'],
          synopsis: 'Synopsis.'
        }
      : null,
    episode: null
  }
}

const batchJob = (id: string, source: string, status: Job['status']): Job => ({
  id,
  kind: 'pipeline',
  batchId: 'b1',
  status,
  step: 'preflight',
  source,
  progress: { step: 'preflight' },
  result:
    status === 'awaiting-confirmation'
      ? {
          outputs: [],
          warnings: [],
          preflight: {
            model: { id: 'm', pricing: { prompt: 1e-6, completion: 1e-6 }, catalogFetchedAt: null },
            approximate: false,
            lines: {
              total: 300,
              cached: 0,
              toTranslate: 300,
              copies: 0,
              chunks: 3,
              skipped: 0,
              untranslated: 0
            },
            tokens: { input: { low: 1, high: 2 }, output: { low: 1, high: 2 } },
            cost: { low: 0.03, high: 0.04 },
            decision: 'needs-confirmation'
          }
        }
      : null,
  error: null,
  attempt: 1,
  createdAt: '2026-11-20T10:00:00.000Z',
  updatedAt: '2026-11-20T10:00:00.000Z',
  startedAt: null,
  finishedAt: null
})

function setup(
  tracksPlan: BatchPlan = plan,
  media: {
    identify?: (name: string) => MediaIdentification
    setTmdbKey?: () => ReturnType<typeof ok>
  } = {}
): {
  create: ReturnType<typeof vi.fn>
  confirm: ReturnType<typeof vi.fn>
  planCall: ReturnType<typeof vi.fn>
  cancel: ReturnType<typeof vi.fn>
  remove: ReturnType<typeof vi.fn>
} {
  let jobs: Job[] = []
  const batch: Batch = {
    id: 'b1',
    name: 'anime',
    kind: 'pipeline',
    root: '/anime',
    createdAt: '2026-11-20T10:00:00.000Z',
    total: 3,
    counts: { 'awaiting-confirmation': 3 },
    state: 'active',
    preflight: {
      awaiting: 3,
      toTranslate: 900,
      repeated: 0,
      cost: { low: 0.1, high: 0.12 },
      approximate: false
    }
  }
  const create = vi.fn(async (req: BatchCreateRequest) => {
    jobs = req.items.map((it, i) =>
      batchJob(`j${i}`, 'path' in it ? it.path : it.video, 'awaiting-confirmation')
    )
    return { ok: true as const, data: batch }
  })
  const confirm = vi.fn(async () => ok({ ...batch, preflight: undefined, counts: { queued: 3 } }))
  const cancel = vi.fn(async () => {
    jobs = jobs.map((j) => ({ ...j, status: 'cancelled' as const }))
    return ok({ ...batch, preflight: undefined, state: 'finished' as const })
  })
  const remove = vi.fn(async () => {
    jobs = []
    return ok({ removed: true as const })
  })
  const planCall = vi.fn(async (req: { kind: string }) =>
    ok(req.kind === 'pipeline' ? tracksPlan : { ...plan, kind: 'translate' as const, items: [] })
  )
  installFakeApi({
    jobs: { list: () => ok(jobs) },
    batches: { plan: planCall as never, create, get: () => ok(batch), confirm, cancel, remove },
    dialog: { openFolder: () => ok({ path: '/anime' }) },
    media: {
      identify: (name: string) => ok((media.identify ?? identify)(name)),
      lookup: (ref: MediaRef) =>
        ok({
          details: {
            provider: 'tmdb',
            id: ref.id,
            kind: ref.kind,
            title: ref.id === 7 ? 'The Show' : 'The Movie',
            genres: ['Animation'],
            genreIds: [16],
            // The show is Japanese animation (→ Anime preset); the movie is not (→ Movie).
            originalLanguage: ref.id === 7 ? 'ja' : 'en',
            synopsis: 'Synopsis.'
          },
          episode: null
        }),
      search: () => ok([])
    },
    sidecars: {
      check: () =>
        ok({
          checkedAt: '',
          manifestUpdatedAt: '',
          offline: false,
          installDir: '',
          tools: [],
          ready: true
        })
    },
    settings: {
      apiKeyStatus: () => ok({ present: true, protection: 'os' as const }),
      get: () => ok(onboardedSettings),
      ...(media.setTmdbKey ? { setTmdbKey: media.setTmdbKey as never } : {})
    },
    presets: {
      list: () =>
        ok([
          preset,
          { ...preset, id: 'builtin:anime', name: 'Anime', mediaType: 'anime' },
          { ...preset, id: 'builtin:movie', name: 'Movie', mediaType: 'movie' }
        ])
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
    history: createMemoryHistory({ initialEntries: ['/translate'] })
  })
  render(<App queryClient={queryClient} router={router} />)
  return { create, confirm, planCall, cancel, remove }
}

afterEach(cleanup)

/** The summary's row labels, in order. */
const summaryRows = (): string[] =>
  within(screen.getByRole('complementary', { name: 'Summary' }))
    .queryAllByRole('button')
    .map((b) => b.firstElementChild?.textContent ?? '')

const next = async (): Promise<void> =>
  userEvent.click(await screen.findByRole('button', { name: 'Continue' }))

describe('Translate several files', () => {
  it('without a TMDB key, Titles offers to add one and regroups by TMDB once it is saved', async () => {
    let saved = false
    setup(plan, {
      identify: (name) =>
        saved ? identify(name) : { ...identify(name), status: 'no-key', match: null },
      setTmdbKey: () => {
        saved = true
        return ok({ present: true })
      }
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Select several files' }))
    await userEvent.click(screen.getByRole('button', { name: 'Choose a folder' }))
    expect(await screen.findByText('3 ready')).toBeTruthy()
    await next()
    await next()

    expect(await screen.findByRole('heading', { name: 'Check the titles' })).toBeTruthy()
    expect(screen.getByText(/With a free TMDB key/)).toBeTruthy()
    // Without a key there is nothing to search: no TMDB field on the works.
    expect(screen.queryByText('TMDB match')).toBeNull()
    expect(screen.queryByRole('article', { name: 'The Show' })).toBeNull()

    await userEvent.click(screen.getByRole('button', { name: 'Add TMDB key' }))
    await userEvent.type(screen.getByLabelText('TMDB key'), 'abc')
    await userEvent.click(screen.getByRole('button', { name: 'Check and save' }))
    expect(await screen.findByRole('article', { name: 'The Show' })).toBeTruthy()
    expect(screen.queryByText(/With a free TMDB key/)).toBeNull()
  })

  it('folder → works grouped by TMDB → one work customized → batch with groups → confirm all', async () => {
    const { create, confirm, planCall } = setup()
    await userEvent.click(await screen.findByRole('button', { name: 'Select several files' }))
    expect(screen.getByRole('heading', { name: 'Choose the files' })).toBeTruthy()
    expect(screen.getByText('Choose a folder or files to get started.')).toBeTruthy()
    expect(summaryRows()).toEqual([])
    await userEvent.click(screen.getByRole('button', { name: 'Choose a folder' }))

    // Both kinds are planned (the folder has only videos, so no choice is offered).
    expect(await screen.findByText('3 ready')).toBeTruthy()
    expect(planCall).toHaveBeenCalledTimes(2)
    expect(screen.getByText('1 left out')).toBeTruthy()
    expect(screen.getByText('2 titles recognized')).toBeTruthy()
    expect(screen.queryByText(/This folder has videos and subtitle files/)).toBeNull()
    // Only the first step's rows: no tracks, works or defaults not seen yet.
    expect(summaryRows()).toEqual(['Source', 'Files'])
    const main = screen.getByRole('main')
    /** The step opened at the top, with focus on `title`. */
    const opened = (title: HTMLElement): void => {
      expect(main.scrollTop).toBe(0)
      expect(document.activeElement).toBe(title)
    }
    main.scrollTop = 500
    await next()

    opened(await screen.findByRole('heading', { name: 'Check the subtitle tracks' }))
    main.scrollTop = 500
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    opened(screen.getByRole('heading', { name: 'Choose the files' }))
    await next()
    expect(summaryRows()).toEqual(['Source', 'Files', 'Tracks'])
    expect(screen.getByText('1 left out')).toBeTruthy()
    await next()

    expect(await screen.findByRole('heading', { name: 'Check the titles' })).toBeTruthy()
    const show = screen.getByRole('article', { name: 'The Show' })
    // Nothing was changed by hand yet: there is nothing to undo.
    expect(screen.queryByRole('button', { name: 'Group automatically again' })).toBeNull()
    // Absolute numbering (`Show - 02`) read as season 1.
    expect(
      within(show)
        .getAllByLabelText('Episode')
        .map((e) => (e as HTMLInputElement).value)
    ).toEqual(['1', '2'])
    expect(
      within(show)
        .getAllByLabelText('Season')
        .map((e) => (e as HTMLInputElement).value)
    ).toEqual(['1', '1'])
    expect(within(show).getByRole('combobox', { name: 'Merge with…' }).className).toContain(
      'w-full'
    )
    expect(within(show).getByRole('combobox', { name: 'Merge with…' }).className).toContain(
      'sm:w-44'
    )
    const moveSelect = within(show).getAllByRole('combobox', { name: 'Move to…' })[0]
    expect(moveSelect.className).toContain('w-full')
    expect(moveSelect.className).toContain('sm:w-36')
    await next()

    expect(await screen.findByRole('heading', { name: 'How to translate each title' })).toBeTruthy()
    // One preset per work, suggested from TMDB; there is no batch-wide preset.
    const showCard = screen.getByRole('button', { name: /^The Show/ }).closest('article')!
    const movieCard = screen.getByRole('button', { name: /^The Movie/ }).closest('article')!
    expect(await within(showCard).findByText('Suggested: Japanese animation on TMDB')).toBeTruthy()
    expect(within(movieCard).getByText('Suggested: a movie on TMDB')).toBeTruthy()
    await userEvent.click(within(movieCard).getByRole('button', { name: 'Customize this title' }))
    await userEvent.type(
      within(movieCard).getByLabelText('Notes for this title (optional)'),
      'Body swap'
    )
    await next()

    expect(await screen.findByRole('heading', { name: 'Output' })).toBeTruthy()
    expect(summaryRows()).toEqual([
      'Source',
      'Files',
      'Tracks',
      'Titles',
      'Preset',
      'Model',
      'Into',
      'Write'
    ])
    main.scrollTop = 500
    await userEvent.click(screen.getByRole('button', { name: 'Translate 3 files' }))
    expect(create).toHaveBeenCalledWith({
      kind: 'pipeline',
      root: '/anime',
      items: [
        { path: '/anime/Show - 01.mkv', trackIds: [2], group: 0, season: 1, episode: 1 },
        { path: '/anime/Show - 02.mkv', trackIds: [2], group: 0, season: 1, episode: 2 },
        { path: '/anime/Movie.2016.mkv', trackIds: [3], group: 1 }
      ],
      groups: [
        {
          name: 'The Show',
          media: { provider: 'tmdb', id: 7, kind: 'series' },
          presetId: 'builtin:anime'
        },
        {
          name: 'The Movie',
          media: { provider: 'tmdb', id: 9, kind: 'movie' },
          presetId: 'builtin:movie',
          notes: 'Body swap'
        }
      ],
      options: { outputMode: 'mux', setDefault: true, keepOriginalSubtitles: true }
    })

    expect(await screen.findByRole('button', { name: 'Translate all' })).toBeTruthy()
    opened(screen.getByRole('region', { name: 'Batch' }))
    // The total, then each file's estimate.
    expect(screen.getByText('900 lines go to the AI')).toBeTruthy()
    expect(screen.getAllByText('US$ 0.030 – 0.040')).toHaveLength(3)
    expect(
      screen.getAllByText('300 lines in the file · 300 sent to the AI · 3 requests')
    ).toHaveLength(3)
    // The batch screen has no step bar of its own: the wizard's steps end at Output.
    expect(screen.queryByRole('list', { name: 'Steps' })).toBeNull()
    expect(screen.getByText('US$ 0.100 – 0.120')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Translate all' }))
    expect(confirm).toHaveBeenCalledWith('b1')
  })

  const toStep = async (last: string): Promise<void> => {
    await userEvent.click(await screen.findByRole('button', { name: 'Select several files' }))
    await userEvent.click(screen.getByRole('button', { name: 'Choose a folder' }))
    await screen.findByText('3 ready')
    for (const heading of [
      'Check the subtitle tracks',
      'Check the titles',
      'How to translate each title',
      'Output'
    ]) {
      await next()
      await screen.findByRole('heading', { name: heading })
      if (heading === last) break
    }
  }

  const toSettings = (): Promise<void> => toStep('How to translate each title')

  it('back to adjust from the cost review: the wizard keeps every choice', async () => {
    const { create, confirm, cancel, remove } = setup()
    await toStep('Output')
    await userEvent.click(screen.getByRole('button', { name: 'Translate 3 files' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Back to adjust' }))

    // Dropped, not kept as cancelled; nothing confirmed.
    expect(await screen.findByRole('heading', { name: 'Output' })).toBeTruthy()
    expect(cancel).toHaveBeenCalledWith('b1')
    expect(remove).toHaveBeenCalledWith('b1')
    expect(confirm).not.toHaveBeenCalled()
    expect(summaryRows()).toEqual([
      'Source',
      'Files',
      'Tracks',
      'Titles',
      'Preset',
      'Model',
      'Into',
      'Write'
    ])
    // Same files, titles (TMDB), presets and language as the first time.
    await userEvent.click(screen.getByRole('button', { name: 'Translate 3 files' }))
    expect(create).toHaveBeenCalledTimes(2)
    expect(create.mock.calls[1][0]).toEqual(create.mock.calls[0][0])
  })

  const srtMovie: BatchPlan = {
    ...plan,
    items: plan.items.map((i) =>
      i.path === '/anime/Movie.2016.mkv'
        ? { ...i, tracks: [{ ...track(3, 'English'), codecId: 'S_TEXT/UTF8', format: 'srt' }] }
        : i
    )
  }

  it('ASS tracks only: the cleanup line says it is unavailable and sends nothing', async () => {
    const { create } = setup()
    await toSettings()
    expect(screen.getByText(/Cleanup: not available for ASS and SSA subtitles/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull()
    await next()
    await screen.findByRole('heading', { name: 'Output' })
    expect(screen.queryByRole('group', { name: 'Subtitle cleanup' })).toBeNull()
    expect(screen.queryByRole('checkbox', { name: 'Ignore the cache' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Translate 3 files' }))
    expect(create.mock.calls[0][0]).not.toHaveProperty('cleanup')
  })

  it('mixed batch: says ASS files stay as they are and sends one choice for all', async () => {
    const { create } = setup(srtMovie)
    await toSettings()
    await userEvent.click(screen.getByRole('button', { name: 'Change' }))
    expect(screen.getByText('ASS and SSA files are not changed.')).toBeTruthy()
    await userEvent.click(screen.getByRole('checkbox', { name: 'Remove style tags' }))
    expect(screen.getByText('Cleanup: remove style tags')).toBeTruthy()
    await next()
    await screen.findByRole('heading', { name: 'Output' })
    await userEvent.click(screen.getByRole('button', { name: 'Translate 3 files' }))
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        cleanup: {
          hearingImpaired: false,
          keepLyrics: true,
          removeTags: true,
          removeEmoji: false
        }
      })
    )
  })

  describe('one recognized title', () => {
    const oneShow: BatchPlan = { ...plan, items: plan.items.slice(0, 2) }
    const toFiles = async (): Promise<void> => {
      await userEvent.click(await screen.findByRole('button', { name: 'Select several files' }))
      await userEvent.click(screen.getByRole('button', { name: 'Choose a folder' }))
      await screen.findByText('2 ready')
    }

    it('says so on the Files step, skips Titles and shows the single-file form', async () => {
      const { create } = setup(oneShow)
      await toFiles()
      expect(screen.getByText('1 title recognized:')).toBeTruthy()
      expect(screen.getByText('The Show')).toBeTruthy()
      expect(screen.queryByText('1 title recognized')).toBeNull()
      expect(screen.getByRole('button', { name: 'Change' })).toBeTruthy()
      await next()
      await screen.findByRole('heading', { name: 'Check the subtitle tracks' })
      await next()

      // Straight to the preset: the same form as a single file, with the suggestion.
      expect(await screen.findByRole('heading', { name: 'How to translate' })).toBeTruthy()
      expect(screen.queryByRole('heading', { name: 'Check the titles' })).toBeNull()
      expect(await screen.findByText('Suggested: Japanese animation on TMDB')).toBeTruthy()
      expect(screen.getByLabelText('Notes for the AI (optional)')).toBeTruthy()
      await userEvent.type(screen.getByLabelText('Notes for the AI (optional)'), 'Hi')
      await next()

      await screen.findByRole('heading', { name: 'Output' })
      expect(screen.queryByRole('checkbox', { name: /confirmation/ })).toBeNull()
      // The Titles step is skipped, but its summary row stays.
      expect(screen.getByRole('button', { name: /^Titles: The Show · 2 episodes/ })).toBeTruthy()
      await userEvent.click(screen.getByRole('button', { name: 'Translate 2 files' }))
      expect(create).toHaveBeenCalledWith({
        kind: 'pipeline',
        root: '/anime',
        items: [
          { path: '/anime/Show - 01.mkv', trackIds: [2], group: 0, season: 1, episode: 1 },
          { path: '/anime/Show - 02.mkv', trackIds: [2], group: 0, season: 1, episode: 2 }
        ],
        groups: [
          {
            name: 'The Show',
            media: { provider: 'tmdb', id: 7, kind: 'series' },
            presetId: 'builtin:anime'
          }
        ],
        notes: 'Hi',
        options: { outputMode: 'mux', setDefault: true, keepOriginalSubtitles: true }
      })
    })
  })

  describe('one recognized title, before the cost review', () => {
    const item = (n: number): BatchPlan['items'][number] => ({
      path: `/anime/Show - ${String(n).padStart(2, '0')}.mkv`,
      relPath: `Show - ${String(n).padStart(2, '0')}.mkv`,
      tracks: [track(2, 'Full')],
      selected: [2]
    })
    const toPreset = async (p: BatchPlan): Promise<void> => {
      setup(p)
      await userEvent.click(await screen.findByRole('button', { name: 'Select several files' }))
      await userEvent.click(screen.getByRole('button', { name: 'Choose a folder' }))
      await screen.findByText(`${p.items.length} ready`)
      await next()
      await screen.findByRole('heading', { name: 'Check the subtitle tracks' })
      await next()
      await screen.findByRole('heading', { name: 'How to translate' })
    }

    it('shows the title and a range of episodes, in the data font', async () => {
      await toPreset({ ...plan, items: [item(1), item(2)] })
      const eps = screen.getByTestId('single-episodes')
      expect(eps.textContent).toBe('S01E01–S01E02')
      expect(eps.className).toContain('data')
      expect(screen.getByText('The Show', { selector: 'p' })).toBeTruthy()
      // The summary keeps its Titles row: title and number of episodes.
      expect(
        screen.getByRole('button', { name: /^Titles: The Show · 2 episodes\. Edit Titles/ })
      ).toBeTruthy()
    })

    it('lists non-contiguous episodes compactly', async () => {
      await toPreset({ ...plan, items: [item(1), item(2), item(4)] })
      expect(screen.getByTestId('single-episodes').textContent).toBe('S01E01–S01E02, S01E04')
      expect(screen.getByRole('button', { name: /^Titles: The Show · 3 episodes/ })).toBeTruthy()
    })

    it('goes back to Titles from the link and keeps the choices', async () => {
      await toPreset({ ...plan, items: [item(1), item(2)] })
      await userEvent.type(screen.getByLabelText('Notes for the AI (optional)'), 'Hi')
      await userEvent.click(screen.getByRole('button', { name: 'Change title or episodes' }))
      expect(await screen.findByRole('heading', { name: 'Check the titles' })).toBeTruthy()
      await next()
      await screen.findByRole('heading', { name: 'How to translate' })
      expect(
        (screen.getByLabelText('Notes for the AI (optional)') as HTMLTextAreaElement).value
      ).toBe('Hi')
    })
  })

  describe('loose subtitles as the source', () => {
    const vobsub: SubtitleTrackInfo = {
      ...track(2, 'DVD'),
      format: null,
      unsupported: 'image-based'
    }
    const srt = (n: number): NonNullable<BatchPlan['items'][number]['looseSubtitles']>[number] => ({
      path: `/anime/Show - 0${n}.en.srt`,
      format: 'srt',
      language: 'en',
      forced: false,
      sdh: false,
      bakasubOutput: false
    })
    const ep = (n: number): BatchPlan['items'][number] => ({
      path: `/anime/Show - 0${n}.mkv`,
      relPath: `Show - 0${n}.mkv`,
      tracks: [track(2, 'Full')],
      selected: [2]
    })
    const withSrt = (n: number): BatchPlan['items'][number] => ({
      path: `/anime/Show - 0${n}.mkv`,
      relPath: `Show - 0${n}.mkv`,
      tracks: [vobsub],
      selected: [],
      subtitle: { path: `/anime/Show - 0${n}.en.srt`, language: 'en' },
      looseSubtitles: [srt(n)]
    })
    const bare: BatchPlan['items'][number] = {
      path: '/anime/Show - 05.mkv',
      relPath: 'Show - 05.mkv',
      tracks: [vobsub],
      selected: [],
      skipped: 'no-supported-track'
    }
    const season: BatchPlan = { ...plan, items: [ep(1), ep(2), withSrt(3), withSrt(4), bare] }

    it('one batch with every episode; the loose ones are marked and can add the original', async () => {
      const { create } = setup(season)
      await userEvent.click(await screen.findByRole('button', { name: 'Select several files' }))
      await userEvent.click(screen.getByRole('button', { name: 'Choose a folder' }))
      await screen.findByText('4 ready')
      await next()
      await screen.findByRole('heading', { name: 'Check the subtitle tracks' })

      // The episode without a text source stays out, saying how to get one.
      expect(screen.getByText(/Translate each one on its own to search OpenSubtitles/)).toBeTruthy()
      await userEvent.click(screen.getByText(/1 left out/))
      expect(screen.getByText('Only image subtitles (PGS, VobSub)')).toBeTruthy()

      // The whole-title choice lists the embedded track and the loose subtitle.
      await userEvent.click(screen.getByRole('button', { name: /The Show/ }))
      await userEvent.click(screen.getByRole('combobox', { name: /Track for the whole title/ }))
      expect(await screen.findByRole('option', { name: /Full.*\(2\/4\)/ })).toBeTruthy()
      expect(
        screen.getByRole('option', { name: /Loose subtitle · English · SRT \(2\/4\)/ })
      ).toBeTruthy()
      await userEvent.keyboard('{Escape}')

      await next()
      await screen.findByRole('heading', { name: 'How to translate' })
      await next()
      await screen.findByRole('heading', { name: 'Output' })
      await userEvent.click(screen.getByRole('button', { name: /More options/ }))
      await userEvent.click(
        screen.getByRole('checkbox', { name: 'Also add the original subtitle to the video' })
      )
      await userEvent.click(screen.getByRole('button', { name: 'Translate 4 files' }))
      const req = create.mock.calls[0][0] as BatchCreateRequest
      expect(req.groups).toHaveLength(1)
      expect(req.items).toEqual([
        { path: '/anime/Show - 01.mkv', trackIds: [2], group: 0, season: 1, episode: 1 },
        { path: '/anime/Show - 02.mkv', trackIds: [2], group: 0, season: 1, episode: 2 },
        {
          path: '/anime/Show - 03.mkv',
          subtitle: { path: '/anime/Show - 03.en.srt', language: 'en' },
          group: 0,
          season: 1,
          episode: 3
        },
        {
          path: '/anime/Show - 04.mkv',
          subtitle: { path: '/anime/Show - 04.en.srt', language: 'en' },
          group: 0,
          season: 1,
          episode: 4
        }
      ])
      expect(req.options).toMatchObject({ outputMode: 'mux', includeSourceSubtitle: true })
    })

    it('without a loose source, the Output step has no "add the original" option', async () => {
      setup({ ...plan, items: [ep(1), ep(2)] })
      await userEvent.click(await screen.findByRole('button', { name: 'Select several files' }))
      await userEvent.click(screen.getByRole('button', { name: 'Choose a folder' }))
      await screen.findByText('2 ready')
      for (const h of ['Check the subtitle tracks', 'How to translate', 'Output']) {
        await next()
        await screen.findByRole('heading', { name: h })
      }
      await userEvent.click(screen.getByRole('button', { name: /More options/ }))
      expect(screen.queryByRole('checkbox', { name: /original subtitle to the video/ })).toBeNull()
    })
  })

  it('the first step switches back to single-file mode', async () => {
    setup()
    await userEvent.click(await screen.findByRole('button', { name: 'Select several files' }))
    await userEvent.click(screen.getByRole('button', { name: 'Translate a single file' }))
    expect(await screen.findByRole('button', { name: 'Select several files' })).toBeTruthy()
  })
})
