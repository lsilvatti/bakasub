// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import '@renderer/i18n'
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
