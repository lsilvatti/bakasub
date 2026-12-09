// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@renderer/i18n'
import type { Job } from '@shared/ipc-contract'
import { FailedLines, JobResult } from './job-result'

afterEach(cleanup)

describe('FailedLines', () => {
  it('shows each line left in the original language: where, why and the text', async () => {
    render(
      <FailedLines
        lines={[
          {
            cueId: 12,
            reason: 'UNTRANSLATED_VALIDATION_FAILED',
            excerpt: '{\\an8}Row, row, fight the power!',
            location: { line: 40, endLine: 42, startMs: 83_000 }
          },
          { cueId: 99, reason: 'UNTRANSLATED_CONTENT_FILTERED' }
        ]}
      />
    )
    await userEvent.click(
      screen.getByRole('button', { name: '2 lines stayed in the original language' })
    )
    expect(screen.getByText('{\\an8}Row, row, fight the power!')).toBeTruthy()
    expect(screen.getByText('00:01:23')).toBeTruthy()
    expect(screen.getByText('The model kept breaking the formatting')).toBeTruthy()
    // Jobs saved before the excerpt existed still say which line it was.
    expect(screen.getByText('Line #99 (text not recorded for this job)')).toBeTruthy()
  })
})

describe('JobResult of a cleaned subtitle', () => {
  const job: Job = {
    id: 'j1',
    kind: 'translate',
    batchId: null,
    status: 'completed',
    step: 'write',
    source: '/a/ep01.en.srt',
    progress: { step: 'write' },
    result: {
      outputs: [],
      warnings: [],
      cache: { hits: 0, misses: 10, copies: 0 },
      cleanup: { removedCues: 3, changedCues: 4 },
      preflight: {
        model: { id: 'a/b', pricing: null, catalogFetchedAt: null },
        approximate: false,
        lines: {
          total: 10,
          cached: 0,
          toTranslate: 10,
          copies: 0,
          chunks: 1,
          skipped: 0,
          untranslated: 0
        },
        cleanup: { removedCues: 3, changedCues: 4 },
        tokens: { input: { low: 1, high: 2 }, output: { low: 1, high: 2 } },
        cost: null,
        decision: 'confirmed'
      }
    },
    error: null,
    attempt: 1,
    createdAt: '',
    updatedAt: '',
    startedAt: null,
    finishedAt: null
  }

  it('shows the removed and changed lines in the line count', () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <JobResult job={job} />
      </QueryClientProvider>
    )
    expect(
      screen.getByText(
        '13 lines in the file · 3 removed by cleanup · 10 sent to the AI · 4 lines changed by cleanup'
      )
    ).toBeTruthy()
  })
})

describe('JobResult: translate again without the cache', () => {
  const finished = (over: Partial<Job>, cache: { hits: number; misses: number }): Job => ({
    id: 'j3',
    kind: 'translate',
    batchId: null,
    status: 'completed',
    step: 'write',
    source: '/a/ep01.en.srt',
    progress: { step: 'write' },
    result: { outputs: [], warnings: [], cache: { ...cache, copies: 0 } },
    error: null,
    attempt: 1,
    createdAt: '',
    updatedAt: '',
    startedAt: null,
    finishedAt: null,
    ...over
  })
  const show = (job: Job, onRetranslate = vi.fn()): ReturnType<typeof vi.fn> => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <JobResult job={job} onRetranslate={onRetranslate} />
      </QueryClientProvider>
    )
    return onRetranslate
  }
  const button = (): HTMLElement | null =>
    screen.queryByRole('button', { name: 'Translate again without the cache' })

  it('is offered when cached lines were reused, and asks for it', async () => {
    const onRetranslate = show(finished({}, { hits: 280, misses: 0 }))
    await userEvent.click(button()!)
    expect(onRetranslate).toHaveBeenCalledOnce()
  })

  it('is not offered when nothing came from the cache, or the cache was already ignored', () => {
    show(finished({}, { hits: 0, misses: 280 }))
    expect(button()).toBeNull()
    cleanup()
    show(finished({ memory: 'skip' }, { hits: 280, misses: 0 }))
    expect(button()).toBeNull()
  })

  it('is not offered for a job that failed', () => {
    show(finished({ status: 'failed' }, { hits: 280, misses: 0 }))
    expect(button()).toBeNull()
  })
})

describe('JobResult warnings', () => {
  const warned = (warnings: NonNullable<Job['result']>['warnings']): Job => ({
    id: 'j2',
    kind: 'translate',
    batchId: null,
    status: 'completed-with-warnings',
    step: 'write',
    source: '/a/ep01.en.srt',
    progress: { step: 'write' },
    result: { outputs: [], warnings },
    error: null,
    attempt: 1,
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    startedAt: null,
    finishedAt: null
  })
  /** Renders the result, opens its folded "Warnings" and returns the warning lines. */
  const show = async (warnings: NonNullable<Job['result']>['warnings']): Promise<string[]> => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <JobResult job={warned(warnings)} />
      </QueryClientProvider>
    )
    const toggle = screen.queryByRole('button', { expanded: false })
    if (toggle) await userEvent.click(toggle)
    return screen.queryAllByRole('listitem').map((li) => li.textContent ?? '')
  }

  afterEach(async () => {
    await act(() => i18n.changeLanguage('en'))
  })

  const all: NonNullable<Job['result']>['warnings'] = [
    { code: 'free-quota', requests: 12, remaining: 3 },
    { code: 'media-not-sent', notesSent: false },
    { code: 'media-not-sent', notesSent: true },
    { code: 'auto-fixed', fixes: ['SRT_TIME_DOT_SEPARATOR', 'SRT_TRAILING_WS'] },
    { code: 'output-mode', model: 'a/b', from: 'json_schema_strict', to: 'json_schema' },
    { code: 'tool', message: 'The track has odd timestamps.' }
  ]

  it('words each warning in English', async () => {
    expect(await show(all)).toEqual([
      'Needed ~12 free requests, with 3 left that day.',
      'The TMDB details were not sent to the AI.',
      'Only your notes went to the AI, without the TMDB details.',
      'Problems fixed in the saved file: Timestamp uses a dot instead of a comma, Trailing whitespace.',
      'a/b did not accept the safer format. Check whether any line was left untranslated.',
      'mkvtoolnix: The track has odd timestamps.'
    ])
  })

  it('follows the app language', async () => {
    await act(() => i18n.changeLanguage('pt-BR'))
    expect(await show([{ code: 'free-quota', requests: 1, remaining: 0 }])).toEqual([
      'Precisava de ~1 requisição grátis, e restavam 0 no dia.'
    ])
  })

  it('says each thing once, however many steps down the answer format went', async () => {
    expect(
      await show([
        { code: 'output-mode', model: 'a/b', from: 'json_schema_strict', to: 'json_schema' },
        { code: 'output-mode', model: 'a/b', from: 'json_schema', to: 'json_object' }
      ])
    ).toHaveLength(1)
  })

  it('still shows the sentences of jobs saved before the codes', async () => {
    expect(await show(['odd timestamps'])).toEqual(['odd timestamps'])
  })
})

describe('JobResult by state', () => {
  const ended = (
    status: Job['status'],
    result: Job['result'],
    error: Job['error'] = null
  ): Job => ({
    id: 'j3',
    kind: 'translate',
    batchId: null,
    status,
    step: 'write',
    source: '/a/ep01.en.srt',
    progress: { step: 'write' },
    result,
    error,
    attempt: 1,
    createdAt: '',
    updatedAt: '',
    startedAt: null,
    finishedAt: null
  })
  const show = (job: Job): void => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <JobResult job={job} />
      </QueryClientProvider>
    )
  }
  const usage = {
    requests: 4,
    promptTokens: 1000,
    completionTokens: 500,
    cachedTokens: 0,
    cost: 0.021,
    costIncomplete: false
  }
  const estimate = {
    model: {
      id: 'a/b',
      pricing: { prompt: 0.000001, completion: 0.000002 },
      catalogFetchedAt: null
    },
    approximate: false,
    lines: { total: 10, cached: 0, toTranslate: 10, copies: 0, chunks: 1 },
    tokens: { input: { low: 1, high: 2 }, output: { low: 1, high: 2 } },
    cost: { low: 0.015, high: 0.026 },
    decision: 'confirmed' as const
  }

  it('done: the status is the biggest element, then the file and a one-line cost', () => {
    show(
      ended('completed', {
        outputs: ['/out/ep01.pt-BR.srt'],
        subtitle: '/out/ep01.pt-BR.srt',
        warnings: [],
        usage,
        preflight: estimate
      })
    )
    const status = screen.getByText('Done')
    expect(status.className).toMatch(/text-xl/)
    expect(screen.getByText('/out/ep01.pt-BR.srt')).toBeTruthy()
    expect(screen.getByText('Cost US$ 0.021 · estimated 0.015–0.026')).toBeTruthy()
    expect(screen.queryByText(/stayed in the original language/)).toBeNull()
  })

  it('done with warnings: a warning status, and the warnings folded', async () => {
    show(
      ended('completed-with-warnings', {
        outputs: [],
        warnings: [{ code: 'media-not-sent', notesSent: false }]
      })
    )
    const status = screen.getByText('Done, with warnings')
    expect(status.className).toMatch(/text-xl.*text-warning|text-warning.*text-xl/)
    const toggle = screen.getByRole('button', { name: 'Warnings' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    await userEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
  })

  it('lines left in the original are folded under their count', async () => {
    show(
      ended('completed-with-warnings', {
        outputs: [],
        warnings: [],
        failedLines: [
          { cueId: 1, reason: 'UNTRANSLATED_VALIDATION_FAILED', excerpt: 'Hello' },
          { cueId: 2, reason: 'UNTRANSLATED_CONTENT_FILTERED', excerpt: 'World' }
        ]
      })
    )
    const toggle = screen.getByRole('button', { name: '2 lines stayed in the original language' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('Hello')).toBeNull()
    await userEvent.click(toggle)
    expect(screen.getByText('Hello')).toBeTruthy()
  })

  it('offers to retry only the lines left in the original', async () => {
    const onRetryLines = vi.fn()
    const lines = {
      outputs: [],
      warnings: [],
      failedLines: [
        { cueId: 1, reason: 'UNTRANSLATED_VALIDATION_FAILED' as const, excerpt: 'Hello' },
        { cueId: 2, reason: 'UNTRANSLATED_CONTENT_FILTERED' as const, excerpt: 'World' }
      ]
    }
    render(
      <QueryClientProvider client={new QueryClient()}>
        <JobResult job={ended('completed-with-warnings', lines)} onRetryLines={onRetryLines} />
      </QueryClientProvider>
    )
    await userEvent.click(screen.getByRole('button', { name: 'Retry these 2 lines' }))
    expect(onRetryLines).toHaveBeenCalledOnce()
    cleanup()
    // Not on a failed job: its own Retry resumes the whole job.
    render(
      <QueryClientProvider client={new QueryClient()}>
        <JobResult job={ended('failed', lines)} onRetryLines={onRetryLines} />
      </QueryClientProvider>
    )
    expect(screen.queryByRole('button', { name: /Retry these/ })).toBeNull()
  })

  it('after a retry of some lines: how many went in and what the retries cost', () => {
    show(
      ended('completed', {
        outputs: ['/out/ep01.pt-BR.srt'],
        warnings: [],
        failedLines: [],
        usage,
        preflight: estimate,
        lineRetry: { lines: 3, translated: 3, usage: { ...usage, requests: 1, cost: 0.002 } }
      })
    )
    expect(screen.getByText('Retry: 3 of 3 lines translated · US$ 0.0020')).toBeTruthy()
    expect(screen.getByText('Cost US$ 0.021 · estimated 0.015–0.026')).toBeTruthy()
  })

  it('failed: the error under a destructive status, with the cost so far', () => {
    show(
      ended(
        'failed',
        { outputs: [], warnings: [], usage, preflight: estimate },
        { code: 'LLM_ERROR', message: 'x' }
      )
    )
    expect(screen.getByText('Failed').className).toMatch(/text-destructive/)
    expect(screen.getByText('Cost so far US$ 0.021')).toBeTruthy()
  })

  it('cancelled: no output and nothing billed when nothing was sent', () => {
    show(ended('cancelled', { outputs: [], warnings: [], preflight: estimate }))
    expect(screen.getByText('Cancelled').className).toMatch(/text-destructive/)
    expect(screen.getByText('Nothing was sent to the AI, so nothing was billed.')).toBeTruthy()
  })
})
