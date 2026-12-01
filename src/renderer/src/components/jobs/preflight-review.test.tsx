// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import { i18n } from '@renderer/i18n'
import type { CoverageEntry, CoverageReport, PreflightEstimate } from '@shared/ipc-contract'
import { PreflightReview } from './preflight-review'

afterEach(async () => {
  cleanup()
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

describe('PreflightReview', () => {
  it('counts the lines once', () => {
    render(<PreflightReview estimate={estimate()} coverage={coverage()} />)
    expect(screen.getByText('Sent to the AI')).toBeTruthy()
    expect(screen.getAllByText('308')).toHaveLength(1)
    expect(screen.getAllByText('412')).toHaveLength(1)
    expect(document.body.textContent).not.toMatch(/to translate\b.*\d|go to the AI|389 of/)
  })

  it('shows tokens and cost in the app language, not the system one', async () => {
    const { unmount } = render(<PreflightReview estimate={estimate()} coverage={coverage()} />)
    expect(screen.getByText('US$ 0.040 – 0.060')).toBeTruthy()
    expect(screen.getByText(/41,800/)).toBeTruthy()
    unmount()
    await i18n.changeLanguage('pt-BR')
    render(<PreflightReview estimate={estimate()} coverage={coverage()} />)
    expect(screen.getByText('US$ 0,040 – 0,060')).toBeTruthy()
    expect(screen.getByText(/41\.800/)).toBeTruthy()
  })

  it('nothing to send because everything is cached', () => {
    render(
      <PreflightReview
        estimate={estimate({ cached: 389, toTranslate: 0, copies: 0, chunks: 0 })}
        coverage={coverage()}
      />
    )
    expect(screen.getByText(/already cached/)).toBeTruthy()
    expect(screen.getByText('From the cache')).toBeTruthy()
    expect(screen.queryByText('Sent to the AI')).toBeNull()
    expect(screen.queryByText('Estimated cost')).toBeNull()
  })

  it('nothing to send because the file has no text, without blaming the cache', () => {
    render(
      <PreflightReview
        estimate={estimate({
          total: 0,
          cached: 0,
          toTranslate: 0,
          copies: 0,
          chunks: 0,
          skipped: 22,
          untranslated: 0
        })}
        coverage={coverage({
          totals: { cues: 22, blocks: 0, translatable: 0, skipped: 22, untranslated: 0 },
          entries: []
        })}
      />
    )
    expect(screen.getByText(/no lines to translate/)).toBeTruthy()
    expect(screen.queryByText(/translation cache/)).toBeNull()
  })

  it('cache ignored', () => {
    render(
      <PreflightReview
        estimate={estimate({ cached: 0, toTranslate: 366 }, { memory: 'skip' })}
        coverage={coverage()}
      />
    )
    expect(screen.getByText('Cache ignored')).toBeTruthy()
    expect(screen.queryByText('From the cache')).toBeNull()
  })

  it('truncated coverage: counts stay complete and the list says what it left out', async () => {
    render(
      <PreflightReview
        estimate={estimate({ total: 389, skipped: 900, untranslated: 1 })}
        coverage={coverage({
          totals: { cues: 1290, blocks: 0, translatable: 389, skipped: 900, untranslated: 1 },
          entries: [entry('untranslated', 1), entry('skipped', 2)],
          truncated: true
        })}
      />
    )
    expect(screen.getByText('1,290')).toBeTruthy()
    expect(screen.getByText('900')).toBeTruthy()
    // Every line kept as is is listed: nothing is missing yet.
    expect(screen.queryByText(/are listed/)).toBeNull()
    await userEvent.click(
      screen.getByRole('button', { name: 'Show lines with nothing to translate' })
    )
    expect(screen.getByText('Showing 2 of 901.')).toBeTruthy()
  })
})

describe('PreflightReview of a cleaned subtitle', () => {
  it('counts what the cleanup removed and changed', () => {
    render(
      <PreflightReview
        estimate={estimate({}, { cleanup: { removedCues: 5, changedCues: 9 } })}
        coverage={coverage()}
      />
    )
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
