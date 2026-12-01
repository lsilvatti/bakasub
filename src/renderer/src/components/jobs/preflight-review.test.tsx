// @vitest-environment jsdom
import { cleanup, render, screen, type RenderResult } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@renderer/i18n'
import type {
  CoverageEntry,
  CoverageReport,
  PreflightEstimate,
  PreflightSampleLine,
  PromptSummary,
  SubtitleInspection
} from '@shared/ipc-contract'
import { subtitleInspection } from '@renderer/test/fixtures'
import { PreflightReview } from './preflight-review'

const file = vi.hoisted(() => ({ inspection: undefined as SubtitleInspection | undefined }))
vi.mock('@renderer/data/media', () => ({
  useInspectSubtitle: () => ({ data: file.inspection, isPending: false, isError: false })
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a href="#">{children}</a>
}))

afterEach(async () => {
  cleanup()
  file.inspection = undefined
  await i18n.changeLanguage('en')
})

const estimate = (
  lines: Partial<PreflightEstimate['lines']> = {},
  over: Partial<PreflightEstimate> = {}
): PreflightEstimate => ({
  model: {
    id: 'google/gemini-2.5-flash',
    pricing: { prompt: 0.0000003, completion: 0.0000025 },
    catalogFetchedAt: null
  },
  approximate: false,
  lines: {
    total: 389,
    cached: 58,
    toTranslate: 308,
    copies: 23,
    chunks: 11,
    skipped: 22,
    untranslated: 1,
    ...lines
  },
  tokens: { input: { low: 41_800, high: 62_700 }, output: { low: 10_900, high: 16_400 } },
  cost: { low: 0.0398, high: 0.0598 },
  decision: 'needs-confirmation',
  ...over
})

const entry = (status: CoverageEntry['status'], line: number): CoverageEntry => ({
  ref: { kind: 'cue', cueId: line },
  status,
  severity: status === 'skipped' ? 'info' : 'warn',
  reason: status === 'skipped' ? 'SKIPPED_DRAWING' : 'UNTRANSLATED_KARAOKE',
  params: {},
  location: { line, endLine: line },
  excerpt: `line ${line}`,
  outcome: 'kept-original',
  actions: []
})

const coverage = (over: Partial<CoverageReport> = {}): CoverageReport => ({
  totals: { cues: 412, blocks: 0, translatable: 389, skipped: 22, untranslated: 1 },
  byReason: {},
  entries: [
    entry('untranslated', 1),
    ...Array.from({ length: 22 }, (_, i) => entry('skipped', i + 2))
  ],
  truncated: false,
  ...over
})

const show = (props: Partial<React.ComponentProps<typeof PreflightReview>> = {}): RenderResult =>
  render(<PreflightReview estimate={estimate()} coverage={coverage()} {...props} />)

const openDetails = (): Promise<void> =>
  userEvent.click(screen.getByRole('button', { name: 'Details' }))

const page = (): string => document.body.textContent ?? ''

const cached = estimate({ cached: 389, toTranslate: 0, copies: 0, chunks: 0 })

const prompt = (unavailable?: string): PromptSummary => ({
  system: 'You translate subtitles.',
  systemTokens: 120,
  glossaryEntries: 0,
  style: true,
  media: {
    tmdb: false,
    episode: false,
    notes: false,
    ...(unavailable ? { unavailable } : {})
  }
})

describe('PreflightReview with a cost', () => {
  it('shows the cost and one line of the funnel, with the rest collapsed', async () => {
    show({ logsJobId: 'j1' })
    expect(screen.getByText('US$ 0.040 – 0.060')).toBeTruthy()
    expect(screen.getByText('308 lines go to the AI · 58 from the cache · 23 repeats')).toBeTruthy()
    const toggle = screen.getByRole('button', { name: 'Details' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(page()).not.toMatch(/41,800|11 requests|google\/gemini|Show logs/)

    await openDetails()
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(/41,800/)).toBeTruthy()
    expect(screen.getByText(/11 requests/)).toBeTruthy()
    expect(screen.getByText(/google\/gemini-2.5-flash/)).toBeTruthy()
    // The whole funnel, adding up to the lines in the file.
    expect(screen.getByText('Lines in the file').parentElement?.textContent).toBe(
      'Lines in the file412'
    )
    expect(screen.getByRole('link', { name: 'Show logs' })).toBeTruthy()
  })

  it('formats money and tokens in the app language, not the system one', async () => {
    await i18n.changeLanguage('pt-BR')
    show()
    expect(screen.getByText('US$ 0,040 – 0,060')).toBeTruthy()
    expect(screen.getByText('308 falas vão para a IA · 58 do cache · 23 repetidas')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Detalhes' }))
    expect(screen.getByText(/41\.800/)).toBeTruthy()
  })

  it('a free model costs nothing', () => {
    show({
      estimate: estimate(
        {},
        {
          model: { id: 'a/b:free', pricing: { prompt: 0, completion: 0 }, catalogFetchedAt: null },
          cost: { low: 0, high: 0 }
        }
      )
    })
    expect(screen.getByText('Free')).toBeTruthy()
    expect(page()).not.toContain('US$')
  })

  it('a variable price says so instead of showing a number', () => {
    show({
      estimate: estimate(
        {},
        { model: { id: 'a/auto', pricing: null, catalogFetchedAt: null }, cost: null }
      )
    })
    expect(screen.getByText('Variable price')).toBeTruthy()
    expect(screen.getByText('Only the tokens are estimated.')).toBeTruthy()
  })

  it.each([
    [false, /Needs ~11 free requests/],
    [null, /could not be checked/]
  ])('a free quota that is short or unknown shows without opening anything', (enough, text) => {
    show({
      estimate: estimate(
        {},
        {
          freeQuota: {
            limit: 50,
            used: 45,
            remaining: enough === null ? null : 5,
            requests: 11,
            enough
          } as never
        }
      )
    })
    expect(screen.getByText(text)).toBeTruthy()
  })

  it('a quota that is enough stays in the details', async () => {
    show({
      estimate: estimate(
        {},
        { freeQuota: { limit: 50, used: 1, remaining: 49, requests: 11, enough: true } as never }
      )
    })
    expect(page()).not.toContain('49 of 50')
    await openDetails()
    expect(screen.getByText(/49 of 50 free requests left today/)).toBeTruthy()
  })

  it('warns that the TMDB details will not be sent, outside the details', () => {
    show({ prompt: prompt('TMDB_UNAVAILABLE') })
    expect(screen.getByRole('alert').textContent).toContain('TMDB details could not be fetched')
    expect(page()).not.toContain('What the AI receives')
  })

  it('shows what the AI receives only in the details', async () => {
    show({ prompt: prompt() })
    expect(screen.queryByText('What the AI receives')).toBeNull()
    await openDetails()
    expect(screen.getByText('What the AI receives')).toBeTruthy()
  })

  it('while re-estimating, the old cost is not shown', () => {
    show({ recalculating: true })
    expect(screen.getByText('Recalculating the cost…')).toBeTruthy()
    expect(page()).not.toContain('US$')
    expect(page()).not.toContain('go to the AI')
  })
})

describe('PreflightReview cache choice', () => {
  it('offers to translate again when something comes from the cache', async () => {
    const onMemory = vi.fn()
    show({ onMemory })
    await userEvent.click(screen.getByRole('button', { name: 'Translate again without the cache' }))
    expect(onMemory).toHaveBeenCalledWith('skip')
  })

  it('says what ignoring the cache does and offers to use it again', async () => {
    const onMemory = vi.fn()
    show({
      onMemory,
      estimate: estimate({ cached: 0, toTranslate: 366 }, { memory: 'skip' })
    })
    expect(screen.getByText(/new translations replace the cached ones/)).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Use the cache' }))
    expect(onMemory).toHaveBeenCalledWith('use')
  })

  it('has nothing to offer when the cache holds none of the lines', () => {
    show({ onMemory: vi.fn(), estimate: estimate({ cached: 0 }) })
    expect(screen.queryByRole('button', { name: /cache/ })).toBeNull()
  })
})

describe('PreflightReview at no cost', () => {
  it('everything cached: one sentence, no funnel and no details', () => {
    show({ estimate: cached, onMemory: vi.fn(), prompt: prompt('TMDB_UNAVAILABLE') })
    expect(
      screen.getByText('All 389 lines are already translated. Nothing goes to the AI, at no cost.')
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Details' })).toBeNull()
    expect(page()).not.toMatch(/Estimated cost|go to the AI|What the AI receives|google\//)
    // Nothing goes to the AI, so missing TMDB details change nothing.
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByRole('button', { name: 'Translate again without the cache' })).toBeTruthy()
  })

  it('a file with no text says so, without blaming the cache', () => {
    show({
      estimate: estimate({
        total: 0,
        cached: 0,
        toTranslate: 0,
        copies: 0,
        chunks: 0,
        skipped: 22,
        untranslated: 0
      }),
      coverage: coverage({
        totals: { cues: 22, blocks: 0, translatable: 0, skipped: 22, untranslated: 0 },
        entries: []
      }),
      onMemory: vi.fn()
    })
    expect(screen.getByText('This file has no lines to translate. No cost.')).toBeTruthy()
    expect(page()).not.toMatch(/cache/i)
  })
})

describe('PreflightReview lines left out', () => {
  it('lists the lines kept in the original with line, timecode, reason and text', () => {
    const kept = {
      ...entry('untranslated', 42),
      location: { line: 42, endLine: 42, startMs: 61000 }
    }
    show({ coverage: coverage({ entries: [kept, entry('skipped', 2)] }) })
    expect(screen.getByText('1 line kept in the original')).toBeTruthy()
    const item = screen.getByText('line 42').closest('li')!
    expect(item.textContent).toContain('Line 42')
    expect(item.textContent).toContain('00:01:01')
    expect(item.textContent).toContain('Karaoke')
    expect(screen.queryByText('line 2')).toBeNull()
  })

  it('shows the lines with nothing to translate on request, in the details', async () => {
    show({
      estimate: estimate({ total: 389, skipped: 900, untranslated: 1 }),
      coverage: coverage({
        totals: { cues: 1290, blocks: 0, translatable: 389, skipped: 900, untranslated: 1 },
        entries: [entry('untranslated', 1), entry('skipped', 2)],
        truncated: true
      })
    })
    // Every line kept as is is listed: nothing is missing yet.
    expect(screen.queryByText(/Showing/)).toBeNull()
    await openDetails()
    expect(screen.getByText('1,290')).toBeTruthy()
    await userEvent.click(
      screen.getByRole('button', { name: 'Show lines with nothing to translate' })
    )
    expect(screen.getByText('line 2')).toBeTruthy()
    expect(screen.getByText('Showing 1 of 900.')).toBeTruthy()
  })

  it('counts what the cleanup removed and changed', async () => {
    show({ estimate: estimate({}, { cleanup: { removedCues: 5, changedCues: 9 } }) })
    await openDetails()
    // 389 translatable + 22 + 1 left after the cleanup, plus the 5 it removed.
    expect(screen.getByText('Lines in the file').parentElement?.textContent).toBe(
      'Lines in the file417'
    )
    expect(screen.getByText('Removed by cleanup').parentElement?.textContent).toBe(
      'Removed by cleanup5'
    )
    expect(screen.getByText('9 lines changed by cleanup')).toBeTruthy()
  })
})

describe('PreflightReview of the source file', () => {
  it('warns that a downloaded subtitle may be out of sync', () => {
    show({ syncRisk: {} })
    expect(screen.getByRole('status').textContent).toContain('may be out of sync')
  })

  it('names both frame rates when they differ, also at no cost', () => {
    show({ estimate: cached, syncRisk: { frameRates: { subtitle: 25, video: 23.976 } } })
    expect(screen.getByRole('status').textContent).toContain(
      'subtitle at 25 fps, video at 23.976 fps'
    )
  })

  it('a doubtful encoding shows without opening the details', () => {
    file.inspection = subtitleInspection({
      encoding: { name: 'windows-1252', confidence: 'low', score: 0.31, bom: false, eol: 'crlf' }
    })
    show({ inspectPath: '/a.srt' })
    expect(screen.getByRole('alert').textContent).toContain('Uncertain encoding')
  })

  it('a clean file keeps its encoding in the details', async () => {
    file.inspection = subtitleInspection()
    show({ inspectPath: '/a.srt' })
    expect(screen.queryByText('UTF-8')).toBeNull()
    await openDetails()
    expect(screen.getByText('UTF-8')).toBeTruthy()
  })
})

describe('PreflightReview sample lines', () => {
  const sample: PreflightSampleLine[] = [
    {
      cueId: 6,
      line: 21,
      startMs: 75_000,
      parts: [
        { kind: 'tag', text: '{\\an8}' },
        { kind: 'text', text: 'You came back.' }
      ]
    },
    {
      cueId: 90,
      line: 358,
      startMs: 3_725_000,
      parts: [
        { kind: 'text', text: '<b>not html</b>' },
        { kind: 'break', text: '⏎' },
        { kind: 'text', text: 'Two lines.' }
      ]
    }
  ]

  it('lists the lines with line number, timecode and the original text', () => {
    show({ sample })
    expect(screen.getByText('Lines from your file that go to the AI')).toBeTruthy()
    expect(screen.getByText('21')).toBeTruthy()
    expect(screen.getByText('00:01:15')).toBeTruthy()
    expect(screen.getByText('358')).toBeTruthy()
    expect(screen.getByText('01:02:05')).toBeTruthy()
    expect(screen.getByText('{\\an8}').className).toContain('text-primary')
    expect(screen.getByText('You came back.').className).not.toContain('text-primary')
  })

  it('renders the text as text, never as HTML', () => {
    const { container } = show({ sample })
    expect(screen.getByText('<b>not html</b>')).toBeTruthy()
    expect(container.querySelector('b')).toBeNull()
  })

  it('shows fewer than three lines as they are', () => {
    show({ sample: sample.slice(0, 1) })
    expect(
      screen.getAllByRole('listitem').filter((li) => li.textContent?.includes('You came'))
    ).toHaveLength(1)
  })

  it('opens jobs recorded before the field existed, without the block', () => {
    show({ sample: undefined })
    expect(page()).not.toMatch(/Lines from your file/)
  })

  it('hides the block when nothing goes to the AI', () => {
    show({ estimate: cached, sample: [] })
    expect(page()).not.toMatch(/Lines from your file/)
  })

  it('hides the block at zero cost, even with lines recorded', () => {
    show({ estimate: cached, sample })
    expect(page()).not.toMatch(/Lines from your file/)
  })

  it('is replaced by the recalculating notice while a new estimate is on its way', () => {
    show({ sample, recalculating: true })
    expect(page()).not.toMatch(/Lines from your file/)
  })
})
