// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  CoverageReport,
  Job,
  JobCreateRequest,
  MediaIdentification,
  PreflightEstimate,
  Preset,
  PublicSettings,
  SubtitleSearchRequest,
  StartPreview,
  LooseSubtitleInfo,
  SubtitleTrackInfo
} from '@shared/ipc-contract'
import { App } from '@renderer/app/app'
import { createAppRouter } from '@renderer/app/router'
import { installFakeApi, ok, type FakeApi } from '@renderer/test/fake-api'
import { onboardedSettings } from '@renderer/test/fixtures'

/** The default tracks plus a second translatable one: the track step has a choice to make. */
const twoTracks: SubtitleTrackInfo[] = [
  {
    id: 1,
    codecId: 'S_HDMV/PGS',
    format: null,
    unsupported: 'image-based',
    language: 'en',
    default: true,
    forced: false
  },
  {
    id: 2,
    codecId: 'S_TEXT/ASS',
    format: 'ass',
    language: 'en',
    default: false,
    forced: false,
    eventCount: 310
  },
  {
    id: 3,
    codecId: 'S_TEXT/UTF8',
    format: 'srt',
    language: 'es',
    default: false,
    forced: false
  }
]

const preset: Preset = {
  id: 'builtin:series',
  builtin: true,
  name: 'Series',
  mediaType: 'series',
  temperature: 0.45,
  prompt: 'Natural dialogue.',
  glossary: [{ source: 'Frieren' }],
  copiedFrom: null,
  createdAt: null
}

const estimate: PreflightEstimate = {
  model: {
    id: 'a/b',
    pricing: { prompt: 1e-6, completion: 2e-6 },
    catalogFetchedAt: '2026-11-19T00:00:00.000Z'
  },
  approximate: false,
  lines: { total: 300, cached: 20, toTranslate: 280, copies: 0, chunks: 7 },
  tokens: { input: { low: 20000, high: 23000 }, output: { low: 8000, high: 9200 } },
  cost: { low: 0.036, high: 0.0414 },
  decision: 'needs-confirmation'
}

const coverage: CoverageReport = {
  totals: { cues: 301, blocks: 301, translatable: 300, skipped: 1, untranslated: 1 },
  byReason: { SKIPPED_NO_LETTERS: 1, UNTRANSLATED_KARAOKE: 1 },
  entries: [
    {
      ref: { kind: 'cue', cueId: 9 },
      status: 'untranslated',
      severity: 'warn',
      reason: 'UNTRANSLATED_KARAOKE',
      params: {},
      location: { line: 42, endLine: 42, startMs: 61_000 },
      excerpt: '{\\k20}La la la',
      outcome: 'kept-original',
      actions: []
    }
  ],
  truncated: false
}

const job = (over: Partial<Job>): Job => ({
  id: 'j1',
  kind: 'translate',
  batchId: null,
  status: 'awaiting-confirmation',
  step: 'preflight',
  source: 'ep01.en.srt',
  progress: { step: 'preflight' },
  result: null,
  error: null,
  attempt: 1,
  createdAt: '2026-11-19T10:00:00.000Z',
  updatedAt: '2026-11-19T10:00:00.000Z',
  startedAt: null,
  finishedAt: null,
  ...over
})

/** TMDB knows the show as Japanese animation (→ the Anime preset is suggested). */
const animeMedia = {
  identify: () =>
    ok({
      release: { title: 'Show' },
      status: 'matched' as const,
      match: {
        provider: 'tmdb' as const,
        id: 7,
        kind: 'series' as const,
        title: 'The Show',
        genres: ['Animation'],
        synopsis: 'Synopsis.'
      },
      episode: null
    } satisfies MediaIdentification),
  lookup: () =>
    ok({
      details: {
        provider: 'tmdb' as const,
        id: 7,
        kind: 'series' as const,
        title: 'The Show',
        genres: ['Animation'],
        genreIds: [16],
        originalLanguage: 'ja',
        synopsis: 'Synopsis.'
      },
      episode: null
    }),
  search: () => ok([])
}

function setup(
  path: string,
  tracks?: SubtitleTrackInfo[],
  media?: typeof animeMedia,
  saved: Partial<PublicSettings> = {},
  looseSubtitles?: LooseSubtitleInfo[]
): {
  fake: FakeApi
  create: ReturnType<typeof vi.fn>
  confirm: ReturnType<typeof vi.fn>
  setMemory: ReturnType<typeof vi.fn>
  retry: ReturnType<typeof vi.fn>
  cancel: ReturnType<typeof vi.fn>
  remove: ReturnType<typeof vi.fn>
  subtitleSearch: ReturnType<typeof vi.fn>
  subtitleDownload: ReturnType<typeof vi.fn>
  update: (over: Partial<Job>) => void
  saveSettings: ReturnType<typeof vi.fn>
  startPreview: ReturnType<typeof vi.fn>
  retranslate: ReturnType<typeof vi.fn>
} {
  let current = job({})
  let preflightEstimate = estimate
  const create = vi.fn(async (req: JobCreateRequest) => {
    const memory = 'memory' in req && req.memory ? req.memory : 'use'
    current = job({ kind: req.kind, memory })
    preflightEstimate = { ...estimate, memory }
    return { ok: true as const, data: current }
  })
  const setMemory = vi.fn(async (_id: string, memory: 'use' | 'skip') => {
    current = { ...current, memory, status: 'queued', result: null }
    preflightEstimate = { ...estimate, memory }
    return { ok: true as const, data: current }
  })
  const retry = vi.fn(async (_id: string, memory?: 'use' | 'skip') => {
    current = { ...current, memory: memory ?? current.memory, status: 'queued' }
    return { ok: true as const, data: current }
  })
  const confirm = vi.fn(async () => {
    current = { ...current, status: 'queued', progress: { step: 'preflight' } }
    return { ok: true as const, data: current }
  })
  const retranslate = vi.fn(async () => {
    current = job({ id: 'j2', memory: 'skip' })
    return { ok: true as const, data: current }
  })
  const cancel = vi.fn(async () => {
    current = { ...current, status: 'cancelled' }
    return { ok: true as const, data: current }
  })
  const remove = vi.fn(() => ok({ removed: true as const }))
  const startPreview = vi.fn(() => ok<StartPreview>({ needsReview: true }))
  const subtitleSearch = vi.fn((req: SubtitleSearchRequest) =>
    ok({
      query: req.query ?? 'Show',
      season: 1,
      episode: 1,
      results: [
        {
          fileId: 77,
          release: 'Show.S01E01.WEB',
          language: 'en',
          downloads: 120,
          hashMatch: true,
          hearingImpaired: false,
          machineTranslated: false,
          trusted: false
        }
      ]
    })
  )
  const subtitleDownload = vi.fn((fileId: number) =>
    ok({
      path: `/cache/opensubtitles/${fileId}.srt`,
      name: `${fileId}.srt`,
      format: 'srt' as const,
      cached: false,
      remaining: 4
    })
  )
  const settings: PublicSettings = {
    ...onboardedSettings,
    'translation.targetLangs': ['pt-BR', 'es'],
    ...saved
  }
  const saveSettings = vi.fn((patch: Partial<PublicSettings>) => ok({ ...settings, ...patch }))
  const fake = installFakeApi({
    jobs: {
      list: () => ok([]),
      create,
      startPreview,
      retranslate,
      confirm,
      setMemory,
      retry,
      cancel,
      remove,
      get: () => ok(current),
      preflight: () => ok({ estimate: preflightEstimate, coverage })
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
      openSubtitlesStatus: () => ok({ keyPresent: true, username: null }),
      get: () => ok(settings),
      update: saveSettings
    },
    presets: {
      list: () =>
        ok([preset, { ...preset, id: 'builtin:anime', name: 'Anime', mediaType: 'anime' as const }])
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
    },
    dialog: { openFiles: () => ok({ paths: [path] }) },
    subtitles: { search: subtitleSearch, download: subtitleDownload },
    media: {
      ...media,
      probe: () =>
        ok({
          attachments: 2,
          ...(looseSubtitles ? { looseSubtitles } : {}),
          subtitles: tracks ?? [
            {
              id: 1,
              codecId: 'S_HDMV/PGS',
              format: null,
              unsupported: 'image-based' as const,
              language: 'en',
              default: true,
              forced: false
            },
            {
              id: 2,
              codecId: 'S_TEXT/ASS',
              format: 'ass' as const,
              language: 'en',
              default: false,
              forced: false,
              eventCount: 310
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
  return {
    fake,
    create,
    confirm,
    setMemory,
    retry,
    cancel,
    remove,
    subtitleSearch,
    subtitleDownload,
    update: (over) => {
      current = { ...current, ...over }
    },
    saveSettings,
    startPreview,
    retranslate
  }
}

afterEach(cleanup)

/** Translate opens straight on the single-file wizard. */
const openSingle = async (): Promise<void> => {
  await screen.findByRole('heading', { name: 'Translate a file' })
}

const next = async (): Promise<void> =>
  userEvent.click(await screen.findByRole('button', { name: 'Continue' }))

const summary = (): HTMLElement => screen.getByRole('complementary', { name: 'Summary' })

/** The summary's row labels, in order. */
const summaryRows = (): string[] =>
  within(summary())
    .queryAllByRole('button')
    .map((b) => b.firstElementChild?.textContent ?? '')

describe('Translate a file', () => {
  it('subtitle: no track step, defaults prefilled, preflight review, confirm, live progress', async () => {
    const { fake, create, confirm } = setup('/subs/ep01.en.srt')
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    expect((await screen.findAllByText('ep01.en.srt')).length).toBeGreaterThan(0)
    const steps = screen.getByRole('list', { name: 'Steps' })
    expect(within(steps).queryByText('Track')).toBeNull()
    await next()

    expect(await screen.findByRole('heading', { name: 'How to translate' })).toBeTruthy()
    expect(await screen.findByText('Natural dialogue.')).toBeTruthy()
    expect(screen.getByText('1 glossary entry')).toBeTruthy()
    // In the selects and in the summary.
    expect(screen.getAllByText('Model AB').length).toBe(2)
    expect(screen.getAllByText('Brazilian Portuguese').length).toBe(2)
    await userEvent.type(screen.getByLabelText('Notes for the AI (optional)'), 'Elf mage')
    await next()

    expect(await screen.findByRole('heading', { name: 'Output' })).toBeTruthy()
    expect(screen.queryByText('Keep the original subtitles in the video')).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Estimate cost' }))
    expect(create).toHaveBeenCalledWith({
      kind: 'translate',
      source: '/subs/ep01.en.srt',
      notes: 'Elf mage',
      confirmBeforeTranslate: true
    })

    expect(await screen.findByText('280 lines go to the AI · 20 from the cache')).toBeTruthy()
    expect(screen.getByText('US$ 0.036 – 0.041')).toBeTruthy()
    expect(screen.getByText('1 line kept in the original')).toBeTruthy()
    expect(screen.getByText(/Karaoke line/)).toBeTruthy()

    await userEvent.click(screen.getByRole('button', { name: 'Translate' }))
    expect(confirm).toHaveBeenCalledWith('j1')
    fake.emit('jobs:progress', {
      id: 'j1',
      status: 'running',
      progress: {
        step: 'translate',
        translation: {
          done: 120,
          total: 280,
          cached: 20,
          chunk: { completed: 2, count: 7, inFlight: 1 }
        },
        cost: 0.012,
        waiting: { reason: 'cooldown', untilMs: Date.now() + 9000 }
      }
    })
    expect(await screen.findByText(/120 of 280 lines/)).toBeTruthy()
    expect(screen.getByText(/Paused after a rate limit · \d s/)).toBeTruthy()
  })

  it('says Create subtitle when everything is in the cache, as the review would', async () => {
    const { create, startPreview } = setup('/subs/ep01.en.srt')
    startPreview.mockImplementation(() => ok({ needsReview: false, toTranslate: 0 }))
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await next()
    await next()

    await userEvent.click(await screen.findByRole('button', { name: 'Create subtitle' }))
    expect(screen.queryByRole('button', { name: 'Estimate cost' })).toBeNull()
    // The preview gets the same request the job is created with.
    expect(startPreview).toHaveBeenCalledWith(create.mock.calls[0][0])
  })

  it('says Translate when the cost is below the auto-confirm limit', async () => {
    const { startPreview } = setup('/subs/ep01.en.srt')
    startPreview.mockImplementation(() => ok({ needsReview: false, toTranslate: 40 }))
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await next()
    await next()

    expect(await screen.findByRole('button', { name: 'Translate' })).toBeTruthy()
  })

  it('after a result from the cache, translates again without it and follows the new job', async () => {
    const { fake, retranslate, update } = setup('/subs/ep01.en.srt')
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await next()
    await next()
    await userEvent.click(screen.getByRole('button', { name: 'Estimate cost' }))
    await screen.findByRole('button', { name: 'Back to adjust' })

    update({
      status: 'completed',
      result: { outputs: [], warnings: [], cache: { hits: 280, misses: 0, copies: 0 } }
    })
    fake.emit('jobs:progress', { id: 'j1', status: 'completed', progress: { step: 'write' } })
    // The cost review has a button with the same words: wait for the result.
    await screen.findByRole('button', { name: 'Translate another file' })
    await userEvent.click(screen.getByRole('button', { name: 'Translate again without the cache' }))

    expect(retranslate).toHaveBeenCalledWith('j1')
    // The wizard now follows the new job: its cost review.
    expect(await screen.findByRole('button', { name: 'Back to adjust' })).toBeTruthy()
  })

  it('keeps Estimate cost while the answer is unknown', async () => {
    const { startPreview } = setup('/subs/ep01.en.srt')
    startPreview.mockImplementation(() => ok({ needsReview: null }))
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await next()
    await next()

    expect(await screen.findByRole('button', { name: 'Estimate cost' })).toBeTruthy()
    await waitFor(() => expect(startPreview).toHaveBeenCalled())
    expect(screen.getByRole('button', { name: 'Estimate cost' })).toBeTruthy()
  })

  it('goes back from the cost review to the wizard with the choices kept', async () => {
    const { create, cancel, remove } = setup('/subs/ep01.en.srt')
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await next()
    await userEvent.type(await screen.findByLabelText('Notes for the AI (optional)'), 'Elf mage')
    await next()
    await userEvent.click(await screen.findByRole('button', { name: 'Estimate cost' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Back to adjust' }))

    expect(await screen.findByRole('heading', { name: 'Output' })).toBeTruthy()
    expect(cancel).toHaveBeenCalledWith('j1')
    expect(remove).toHaveBeenCalledWith('j1')
    await userEvent.click(screen.getByRole('button', { name: 'Estimate cost' }))
    expect(create).toHaveBeenLastCalledWith(
      expect.objectContaining({ source: '/subs/ep01.en.srt', notes: 'Elf mage' })
    )
  })

  it('ignore the cache: preflight review (re-estimate) and retry, not the wizard', async () => {
    const { fake, create, setMemory, retry, update } = setup('/subs/ep01.en.srt')
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await next()
    await next()
    // The wizard has no cache option: its home is the cost review.
    expect(screen.queryByRole('checkbox', { name: 'Ignore the cache' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Estimate cost' }))
    expect(create).toHaveBeenCalledWith(expect.not.objectContaining({ memory: 'skip' }))

    // Review: ignoring the cache re-estimates; switching back does too.
    await userEvent.click(
      await screen.findByRole('button', { name: 'Translate again without the cache' })
    )
    expect(setMemory).toHaveBeenCalledWith('j1', 'skip')
    expect(await screen.findByText('Recalculating the cost…')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Translate' })).toHaveProperty('disabled', true)

    // Failed: the retry starts from the job's choice and can switch it.
    update({ status: 'failed', memory: 'skip', error: { code: 'LLM_UNAVAILABLE', message: 'x' } })
    fake.emit('jobs:progress', { id: 'j1', status: 'failed', progress: { step: 'translate' } })
    await screen.findByRole('button', { name: 'Retry' })
    const again = screen.getByRole('checkbox', { name: 'Ignore the cache' })
    expect(again.getAttribute('aria-checked')).toBe('true')
    await userEvent.click(again)
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(retry).toHaveBeenCalledWith('j1', 'use')
  })

  it('video: subtitle-only output hides the mux options and previews the file name', async () => {
    const { create } = setup('/v/ep01.mkv')
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await next()
    await screen.findByRole('heading', { name: 'How to translate' })
    await next()
    // Default: the MKV itself, replaced, with its mux options.
    const preview = await screen.findByRole('region', { name: 'Files that will be written' })
    expect(within(preview).getByText('ep01.mkv')).toBeTruthy()
    // The mux options wait under "More options", with a line that sums them up.
    expect(screen.queryByText('Keep the original subtitles in the video')).toBeNull()
    expect(
      screen.getByText('translated subtitle is the default · keeps the original subtitles')
    ).toBeTruthy()
    // Always next to the source: no folder or "replace" choice.
    expect(screen.queryByRole('button', { name: 'Choose folder' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: /More options/ }))
    expect(screen.getByText('Keep the original subtitles in the video')).toBeTruthy()
    await userEvent.click(screen.getByRole('radio', { name: /Subtitle file only/ }))
    expect(screen.queryByText('Keep the original subtitles in the video')).toBeNull()
    expect(screen.queryByText('Make the translated subtitle the default track')).toBeNull()
    expect(within(preview).queryByText('ep01.mkv')).toBeNull()
    expect(within(preview).getByText(/ep01\.pt-BR\.(ass|srt)/)).toBeTruthy()
    expect(screen.getByText(/Players load it on their own/)).toBeTruthy()
    expect(screen.queryByText(/Ignore the cache/)).toBeNull()
    expect(screen.queryByText(/More options/)).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Estimate cost' }))
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({ kind: 'pipeline', options: { outputMode: 'subtitle' } })
    )
  })

  it('video: track step preselects a translatable track; image tracks are disabled', async () => {
    const { create } = setup('/v/ep01.mkv', twoTracks)
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await next()
    const group = await screen.findByRole('radiogroup')
    const radios = await within(group).findAllByRole('radio')
    expect((radios[0] as HTMLButtonElement).disabled).toBe(true)
    expect(within(radios[0]).getByText('Image subtitles are not supported')).toBeTruthy()
    expect(radios[1].getAttribute('aria-checked')).toBe('true')
    expect(screen.queryByText(/attached fonts/)).toBeNull()
    await next()
    await next()
    await userEvent.click(await screen.findByRole('button', { name: /More options/ }))
    await userEvent.click(screen.getByText('Make the translated subtitle the default track'))
    await userEvent.click(screen.getByRole('button', { name: 'Estimate cost' }))
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'pipeline',
        trackId: 2,
        options: { outputMode: 'mux', setDefault: false, keepOriginalSubtitles: true }
      })
    )
  })

  it('a video that already has a subtitle in the target language asks before translating', async () => {
    const { create } = setup('/v/ep01.mkv', [
      {
        id: 2,
        codecId: 'S_TEXT/ASS',
        format: 'ass',
        language: 'en',
        default: false,
        forced: false
      },
      {
        id: 5,
        codecId: 'S_TEXT/ASS',
        format: 'ass',
        language: 'por',
        name: 'Fansub',
        default: false,
        forced: false
      }
    ])
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await next()
    await next()
    expect(await screen.findByText('Already has a Brazilian Portuguese subtitle')).toBeTruthy()
    await next()
    await userEvent.click(await screen.findByRole('button', { name: 'Estimate cost' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText(/Brazilian Portuguese track \(Fansub\)/)).toBeTruthy()
    expect(create).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Translate anyway' }))
    expect(create).toHaveBeenCalled()
  })

  it('subtitle: the summary grows with the reached steps and never shows a placeholder', async () => {
    setup('/subs/ep01.en.srt')
    await openSingle()
    expect(within(summary()).getByText('Choose a file to get started.')).toBeTruthy()
    expect(summaryRows()).toEqual([])

    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await screen.findAllByText('ep01.en.srt')
    expect(summaryRows()).toEqual(['File'])
    await next()

    await screen.findByRole('heading', { name: 'How to translate' })
    // No TMDB work: no "Media" row.
    expect(summaryRows()).toEqual(['File', 'Preset', 'Model', 'Into'])
    await next()

    await screen.findByRole('heading', { name: 'Output' })
    expect(summaryRows()).toEqual(['File', 'Preset', 'Model', 'Into', 'Output'])
    expect(within(summary()).getByText('ep01.pt-BR.srt')).toBeTruthy()

    // Back to the first step: the reached rows stay, and still link to their step.
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    await screen.findByRole('heading', { name: 'Choose what to translate' })
    expect(summaryRows()).toEqual(['File', 'Preset', 'Model', 'Into', 'Output'])
    expect(within(summary()).queryByText('—')).toBeNull()
    for (const b of within(summary()).getAllByRole('button'))
      expect(b.getAttribute('aria-label')).not.toContain('—')
    await userEvent.click(within(summary()).getByRole('button', { name: /^Output:/ }))
    expect(await screen.findByRole('heading', { name: 'Output' })).toBeTruthy()
  })

  it('video: the track row comes with the track step, the media row with a TMDB work', async () => {
    setup('/v/Show - 01.mkv', twoTracks, animeMedia)
    await openSingle()
    expect(summaryRows()).toEqual([])
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await screen.findAllByText('Show - 01.mkv')
    expect(summaryRows()).toEqual(['File'])
    await next()

    await screen.findByRole('radiogroup')
    expect(await within(summary()).findByText('English · ASS')).toBeTruthy()
    expect(summaryRows()).toEqual(['File', 'Track'])
    await next()

    expect(await within(summary()).findByText('The Show')).toBeTruthy()
    expect(summaryRows()).toEqual(['File', 'Track', 'Preset', 'Model', 'Into', 'Media'])
    await next()

    await screen.findByRole('heading', { name: 'Output' })
    expect(summaryRows()).toEqual(['File', 'Track', 'Preset', 'Model', 'Into', 'Media', 'Output'])
  })

  it('a video with one translatable track skips the track step; "Change" brings it back', async () => {
    const { create } = setup('/v/ep01.mkv')
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await screen.findAllByText('ep01.mkv')
    await next()

    // Straight to the preset step, focus on its title, the track already in the summary.
    const preset = await screen.findByRole('heading', { name: 'How to translate' })
    await waitFor(() => expect(document.activeElement).toBe(preset))
    expect(screen.queryByRole('radiogroup')).toBeNull()
    expect(summaryRows()).toEqual(['File', 'Track', 'Preset', 'Model', 'Into'])
    const row = within(summary()).getByRole('button', { name: /^Track:/ })
    expect(row.textContent).toContain('English · ASS')
    expect(within(row).getByText('Change')).toBeTruthy()

    // Back skips the skipped step too.
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(await screen.findByRole('heading', { name: 'Choose what to translate' })).toBeTruthy()
    await next()
    await screen.findByRole('heading', { name: 'How to translate' })

    // "Change": the track step opens with focus on its title; the way on is the usual one.
    await userEvent.click(within(summary()).getByRole('button', { name: /^Track:/ }))
    const track = await screen.findByRole('heading', { name: 'Pick the subtitle track' })
    await waitFor(() => expect(document.activeElement).toBe(track))
    expect(within(await screen.findByRole('radiogroup')).getAllByRole('radio')).toHaveLength(2)
    expect(within(summary()).queryByText('Change')).toBeNull()
    await next()
    const again = await screen.findByRole('heading', { name: 'How to translate' })
    await waitFor(() => expect(document.activeElement).toBe(again))
    await next()
    await userEvent.click(await screen.findByRole('button', { name: 'Estimate cost' }))
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ kind: 'pipeline', trackId: 2 }))
  })

  it('the track step opens with two or more translatable tracks', async () => {
    setup('/v/ep01.mkv', twoTracks)
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await next()
    expect(await screen.findByRole('radiogroup')).toBeTruthy()
    expect(summaryRows()).toEqual(['File', 'Track'])
    expect(within(summary()).queryByText('Change')).toBeNull()
  })

  it('the track step opens when no track can be translated', async () => {
    setup('/v/ep02.mkv', [twoTracks[0]])
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await next()
    expect(await screen.findByText('This video has no translatable subtitle tracks.')).toBeTruthy()
  })

  it('reached steps can be revisited from the step bar without Continue', async () => {
    setup('/subs/ep01.en.srt')
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await next()
    await next()
    expect(await screen.findByRole('heading', { name: 'Output' })).toBeTruthy()
    const steps = screen.getByRole('list', { name: 'Steps' })
    await userEvent.click(within(steps).getByRole('button', { name: /File/ }))
    expect(await screen.findByRole('heading', { name: 'Choose what to translate' })).toBeTruthy()
    await userEvent.click(within(steps).getByRole('button', { name: /Output/ }))
    expect(await screen.findByRole('heading', { name: 'Output' })).toBeTruthy()
  })

  it('suggests the preset from TMDB; picking another and back follows the suggestion again', async () => {
    const { create } = setup('/subs/Show - 01.en.srt', undefined, animeMedia)
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await next()
    expect(await screen.findByText('Suggested: Japanese animation on TMDB')).toBeTruthy()
    const presetSelect = screen.getAllByRole('combobox')[0]
    expect(within(presetSelect).getByText('Anime')).toBeTruthy()

    await userEvent.click(presetSelect)
    await userEvent.click(await screen.findByRole('option', { name: 'Series' }))
    await userEvent.click(await screen.findByRole('button', { name: /Back to the suggestion/ }))
    expect(await screen.findByText('Suggested: Japanese animation on TMDB')).toBeTruthy()

    await next()
    await userEvent.click(await screen.findByRole('button', { name: 'Estimate cost' }))
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ presetId: 'builtin:anime' }))
  })

  it('each step opens at the top with focus on its title, forward, back and into the job', async () => {
    setup('/subs/ep01.en.srt')
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await screen.findAllByText('ep01.en.srt')
    const main = screen.getByRole('main')
    const opened = async (title: () => HTMLElement): Promise<void> => {
      await waitFor(() => expect(document.activeElement).toBe(title()))
      expect(main.scrollTop).toBe(0)
      main.scrollTop = 500
    }
    const heading = (name: string) => (): HTMLElement => screen.getByRole('heading', { name })
    main.scrollTop = 500
    await next()
    await opened(heading('How to translate'))
    await next()
    await opened(heading('Output'))
    await userEvent.click(screen.getByRole('button', { name: 'Back' }))
    await opened(heading('How to translate'))
    await next()
    await opened(heading('Output'))
    await userEvent.click(screen.getByRole('button', { name: 'Estimate cost' }))
    await opened(() => screen.getByRole('region', { name: 'ep01.en.srt' }))
  })

  it('keeps the wizard where it was after visiting another page', async () => {
    setup('/subs/ep01.en.srt')
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await next()
    await userEvent.type(screen.getByLabelText('Notes for the AI (optional)'), 'Elf mage')

    const nav = screen.getByRole('navigation')
    await userEvent.click(within(nav).getByRole('link', { name: 'Extract' }))
    expect(screen.queryByRole('heading', { name: 'How to translate' })).toBeNull()
    await userEvent.click(within(nav).getByRole('link', { name: 'Translate' }))

    expect(await screen.findByRole('heading', { name: 'How to translate' })).toBeTruthy()
    expect(
      (screen.getByLabelText('Notes for the AI (optional)') as HTMLTextAreaElement).value
    ).toBe('Elf mage')
  })
})

describe('subtitle cleanup', () => {
  const box = (name: string): HTMLButtonElement =>
    screen.getByRole<HTMLButtonElement>('checkbox', { name })

  /** A subtitle file has no track step: the cleanup line is on "How to translate". */
  const subtitleToPreset = async (): Promise<void> => {
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await next()
    await screen.findByRole('heading', { name: 'How to translate' })
  }
  const change = async (): Promise<void> => {
    await userEvent.click(screen.getByRole('button', { name: 'Change' }))
    await screen.findByRole('group', { name: 'Subtitle cleanup' })
  }

  it('is off at first; the choice goes with the job and is remembered', async () => {
    const { create, saveSettings } = setup('/s/ep01.en.srt')
    await subtitleToPreset()
    expect(screen.getByText('Cleanup: none')).toBeTruthy()
    await change()
    expect(box('Remove emoji').getAttribute('aria-checked')).toBe('false')
    expect(box('Keep song lyrics').disabled).toBe(true)
    await userEvent.click(box('Remove hearing-impaired text'))
    await userEvent.click(box('Remove emoji'))
    expect(
      screen.getByText('Cleanup: remove hearing-impaired text, keep lyrics, remove emoji')
    ).toBeTruthy()
    await next()
    // The wizard's output step has no cleanup and no cache option.
    expect(screen.queryByRole('group', { name: 'Subtitle cleanup' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Estimate cost' }))
    const chosen = {
      hearingImpaired: true,
      keepLyrics: true,
      removeTags: false,
      removeEmoji: true
    }
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ cleanup: chosen }))
    await waitFor(() =>
      expect(saveSettings).toHaveBeenCalledWith({ 'translation.cleanup': chosen })
    )
  })

  it('starts from the remembered choice', async () => {
    const remembered = {
      hearingImpaired: false,
      keepLyrics: true,
      removeTags: true,
      removeEmoji: false
    }
    const { create, saveSettings } = setup('/s/ep01.en.vtt', undefined, undefined, {
      'translation.cleanup': remembered
    })
    await subtitleToPreset()
    await screen.findByText('Cleanup: remove style tags')
    await change()
    expect(box('Remove style tags').getAttribute('aria-checked')).toBe('true')
    await next()
    await userEvent.click(screen.getByRole('button', { name: 'Estimate cost' }))
    expect(create).toHaveBeenCalledWith(expect.objectContaining({ cleanup: remembered }))
    expect(saveSettings).not.toHaveBeenCalled()
  })

  it('ASS input: disabled with the reason, nothing sent, the remembered choice kept', async () => {
    const { create, saveSettings } = setup('/v/ep01.mkv', undefined, undefined, {
      'translation.cleanup': {
        hearingImpaired: true,
        keepLyrics: true,
        removeTags: true,
        removeEmoji: true
      }
    })
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await next()
    await screen.findByRole('heading', { name: 'How to translate' })
    expect(screen.getByText(/Cleanup: not available for ASS and SSA subtitles/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Change' })).toBeNull()
    await next()
    await userEvent.click(screen.getByRole('button', { name: 'Estimate cost' }))
    expect(create).toHaveBeenCalledTimes(1)
    expect(create.mock.calls[0][0]).not.toHaveProperty('cleanup')
    expect(saveSettings).not.toHaveBeenCalled()
  })
})

describe('a video with no subtitle to translate', () => {
  const pgsOnly: SubtitleTrackInfo[] = [
    {
      id: 1,
      codecId: 'S_HDMV/PGS',
      format: null,
      unsupported: 'image-based',
      language: 'en',
      default: true,
      forced: false
    }
  ]
  const toTrackStep = async (): Promise<void> => {
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await next()
    await screen.findByText('This video has no translatable subtitle tracks.')
  }

  it('cannot continue until a subtitle is brought in; a file from disk is enough', async () => {
    const { create } = setup('/videos/Show.S01E01.mkv', [])
    await toTrackStep()
    expect((screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(
      true
    )
    await userEvent.click(screen.getByRole('button', { name: 'Choose a subtitle file' }))
    expect(await screen.findByText('Your file')).toBeTruthy()
    await next()
    await next()
    await screen.findByRole('heading', { name: 'Output' })
    await userEvent.click(screen.getByRole('button', { name: 'Estimate cost' }))
    expect(create).toHaveBeenCalledWith({
      kind: 'pipeline',
      source: '/videos/Show.S01E01.mkv',
      subtitle: { path: '/videos/Show.S01E01.mkv' },
      options: { outputMode: 'mux', setDefault: true, keepOriginalSubtitles: true },
      confirmBeforeTranslate: true
    })
  })

  it('image-only tracks: searches OpenSubtitles on its own, downloads the pick and can embed the original', async () => {
    const { create, subtitleSearch, subtitleDownload } = setup('/videos/Show.S01E01.mkv', pgsOnly)
    await toTrackStep()
    await userEvent.click(screen.getByRole('button', { name: 'Search OpenSubtitles' }))
    const dialog = await screen.findByRole('dialog')
    expect(await within(dialog).findByText('Made for this file')).toBeTruthy()
    expect(subtitleSearch).toHaveBeenCalledWith({
      videoPath: '/videos/Show.S01E01.mkv',
      languages: onboardedSettings['tracks.preferredSourceLangs']
    })
    expect((within(dialog).getByLabelText('Title') as HTMLInputElement).value).toBe('Show')

    await userEvent.click(within(dialog).getByRole('button', { name: 'Use Show.S01E01.WEB' }))
    expect(subtitleDownload).toHaveBeenCalledWith(77)
    expect((await screen.findAllByText(/Show\.S01E01\.WEB/)).length).toBeGreaterThan(0)
    expect(screen.queryByRole('dialog')).toBeNull()

    await next()
    await next()
    await userEvent.click(await screen.findByRole('button', { name: /More options/ }))
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Also add the original subtitle to the video' })
    )
    await userEvent.click(screen.getByRole('button', { name: 'Estimate cost' }))
    expect(create).toHaveBeenCalledWith({
      kind: 'pipeline',
      source: '/videos/Show.S01E01.mkv',
      subtitle: { path: '/cache/opensubtitles/77.srt', language: 'en' },
      options: {
        outputMode: 'mux',
        setDefault: true,
        keepOriginalSubtitles: true,
        includeSourceSubtitle: true
      },
      confirmBeforeTranslate: true
    })
  })

  it('a video with tracks still offers another subtitle, and picking one drops the track', async () => {
    setup('/videos/Show.S01E01.mkv', twoTracks)
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await next()
    expect(await screen.findByText('Use another subtitle')).toBeTruthy()
    const radio = (): HTMLElement => screen.getByRole('radio', { checked: true })
    expect(radio()).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Choose a subtitle file' }))
    await screen.findByText('Your file')
    expect(screen.queryByRole('radio', { checked: true })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Remove this subtitle' }))
    expect(await screen.findByRole('radio', { checked: true })).toBeTruthy()
  })
})

describe('loose subtitles on the track step', () => {
  const vobsub: SubtitleTrackInfo = {
    id: 1,
    codecId: 'S_VOBSUB',
    format: null,
    unsupported: 'image-based',
    language: 'en',
    default: true,
    forced: false
  }
  const srtTrack: SubtitleTrackInfo = {
    id: 2,
    codecId: 'S_TEXT/UTF8',
    format: 'srt',
    language: 'en',
    default: false,
    forced: false
  }
  const file = (over: Partial<LooseSubtitleInfo> = {}): LooseSubtitleInfo => ({
    path: '/v/ep01.en.srt',
    format: 'srt',
    language: 'en',
    forced: false,
    sdh: false,
    bakasubOutput: false,
    ...over
  })
  const toStep = async (): Promise<void> => {
    await openSingle()
    await userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
    await next()
  }

  it('only VobSub + one loose file: it is chosen, the flow goes on and the job carries it', async () => {
    const { create } = setup('/v/ep01.mkv', [vobsub], undefined, {}, [file()])
    await toStep()
    // One source in total: the step is skipped and the file shows in the summary.
    await screen.findByRole('heading', { name: 'How to translate' })
    const row = within(summary()).getByRole('button', { name: /^Track:/ })
    expect(row.textContent).toContain('ep01.en.srt · File in folder')
    expect(within(row).getByText('Change')).toBeTruthy()

    await next()
    await userEvent.click(await screen.findByRole('button', { name: /More options/ }))
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Also add the original subtitle to the video' })
    )
    await userEvent.click(screen.getByRole('button', { name: 'Estimate cost' }))
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        kind: 'pipeline',
        subtitle: { path: '/v/ep01.en.srt', language: 'en' },
        options: expect.objectContaining({ includeSourceSubtitle: true })
      })
    )
  })

  it('one track + one loose file: the step opens, lists both with their origin and picks the loose file', async () => {
    const { create } = setup('/v/ep01.mkv', [srtTrack], undefined, {}, [
      file({ path: '/v/ep01.pt-BR.forced.srt', language: 'pt-BR', forced: true, sdh: true })
    ])
    await toStep()
    const radios = within(await screen.findByRole('radiogroup')).getAllByRole('radio')
    expect(radios).toHaveLength(2)
    expect(within(radios[0]).getByText('In the video')).toBeTruthy()
    // Language, origin, format and flags, as text.
    expect(within(radios[1]).getByText('File in folder')).toBeTruthy()
    expect(within(radios[1]).getByText('Brazilian Portuguese')).toBeTruthy()
    expect(within(radios[1]).getByText('srt')).toBeTruthy()
    expect(within(radios[1]).getByText('Forced')).toBeTruthy()
    expect(within(radios[1]).getByText('Hearing impaired')).toBeTruthy()
    // The embedded track wins the ranking tie; the loose file is an alternative.
    expect(radios[0].getAttribute('aria-checked')).toBe('true')
    expect(screen.getByRole('button', { name: 'Choose a subtitle file' })).toBeTruthy()

    await userEvent.click(radios[1])
    expect(radios[0].getAttribute('aria-checked')).toBe('false')
    expect(radios[1].getAttribute('aria-checked')).toBe('true')
    await next()
    await next()
    await userEvent.click(await screen.findByRole('button', { name: 'Estimate cost' }))
    const req = create.mock.calls[0][0] as JobCreateRequest
    expect(req).toMatchObject({
      kind: 'pipeline',
      subtitle: { path: '/v/ep01.pt-BR.forced.srt', language: 'pt-BR' }
    })
    expect(req).not.toHaveProperty('trackId')
  })

  it('two loose files and no track: the step opens', async () => {
    setup('/v/ep01.mkv', [vobsub], undefined, {}, [
      file(),
      file({ path: '/v/ep01.es.srt', language: 'es' })
    ])
    await toStep()
    expect(await screen.findByRole('heading', { name: 'Pick the subtitle track' })).toBeTruthy()
    expect(within(await screen.findByRole('radiogroup')).getAllByRole('radio')).toHaveLength(3)
  })

  it('one track and no loose file: the step is skipped, as before; an earlier output is not a source', async () => {
    setup('/v/ep01.mkv', [srtTrack], undefined, {}, [file({ bakasubOutput: true })])
    await toStep()
    await screen.findByRole('heading', { name: 'How to translate' })
    expect(within(summary()).getByRole('button', { name: /^Track:/ }).textContent).toContain(
      'English · SRT'
    )
  })
})
