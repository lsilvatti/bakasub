// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { i18n } from '@renderer/i18n'
import type { Job } from '@shared/ipc-contract'
import { FailedLines, JobResult } from './job-result'

afterEach(cleanup)

describe('FailedLines', () => {
  it('shows each line left in the original language: where, why and the text', () => {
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
    expect(screen.getByText('2 lines stayed in the original language')).toBeTruthy()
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
  const show = (warnings: NonNullable<Job['result']>['warnings']): string[] => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <JobResult job={warned(warnings)} />
      </QueryClientProvider>
    )
    return screen.queryAllByRole('listitem', { hidden: true }).map((li) => li.textContent ?? '')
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

  it('words each warning in English', () => {
    expect(show(all)).toEqual([
      'Needed ~12 free requests, with 3 left that day.',
      'The TMDB details were not sent to the AI.',
      'Only your notes went to the AI, without the TMDB details.',
      'Problems fixed in the saved file: Timestamp uses a dot instead of a comma, Trailing whitespace.',
      'a/b did not accept the stricter answer format, so BakaSub used a simpler one.',
      'mkvtoolnix: The track has odd timestamps.'
    ])
  })

  it('follows the app language', async () => {
    await act(() => i18n.changeLanguage('pt-BR'))
    expect(show([{ code: 'free-quota', requests: 1, remaining: 0 }])).toEqual([
      'Precisava de ~1 requisição grátis, e restavam 0 no dia.'
    ])
  })

  it('says each thing once, however many steps down the answer format went', () => {
    expect(
      show([
        { code: 'output-mode', model: 'a/b', from: 'json_schema_strict', to: 'json_schema' },
        { code: 'output-mode', model: 'a/b', from: 'json_schema', to: 'json_object' }
      ])
    ).toHaveLength(1)
  })

  it('still shows the sentences of jobs saved before the codes', () => {
    expect(show(['odd timestamps'])).toEqual(['odd timestamps'])
  })
})
