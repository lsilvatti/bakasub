// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@renderer/i18n'
import type { Batch, Job, PreflightEstimate } from '@shared/ipc-contract'
import { BatchDetail } from './batch-detail'

const state = vi.hoisted(() => ({ batch: undefined as Batch | undefined }))
vi.mock('@renderer/data/batches', () => ({
  useBatch: () => ({ data: state.batch }),
  useBatchAction: () => ({ mutate: vi.fn(), isPending: false })
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>
}))

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

const job = (
  id: string,
  lines: Partial<PreflightEstimate['lines']>,
  memory: 'use' | 'skip' = 'use'
): Job => ({
  id,
  kind: 'translate',
  batchId: 'b1',
  status: 'awaiting-confirmation',
  step: 'preflight',
  source: `/anime/${id}.srt`,
  progress: { step: 'preflight' },
  result: {
    outputs: [],
    warnings: [],
    preflight: {
      model: { id: 'a/b', pricing: { prompt: 1e-6, completion: 1e-6 }, catalogFetchedAt: null },
      approximate: false,
      lines: {
        total: 0,
        cached: 0,
        toTranslate: 0,
        copies: 0,
        chunks: 0,
        skipped: 0,
        untranslated: 0,
        ...lines
      },
      memory,
      tokens: { input: { low: 1, high: 2 }, output: { low: 1, high: 2 } },
      cost: { low: 0.0398, high: 0.0598 },
      decision: 'needs-confirmation'
    }
  },
  error: null,
  attempt: 1,
  createdAt: '',
  updatedAt: '',
  startedAt: null,
  finishedAt: null
})

const show = (jobs: Job[], name: string | null = 'anime'): void => {
  state.batch = {
    id: 'b1',
    name,
    kind: 'translate',
    root: null,
    createdAt: '',
    total: jobs.length,
    counts: {},
    state: 'active',
    preflight: {
      awaiting: jobs.length,
      toTranslate: 0,
      cost: { low: 0.1, high: 1234.5 },
      approximate: false
    }
  }
  render(<BatchDetail id="b1" jobs={jobs} phase="review" onAnother={() => undefined} />)
}

describe('batch title', () => {
  const heading = (): string | null => screen.getByRole('heading', { level: 2 }).textContent

  it('a batch of loose files is titled in the UI language, also after switching it', async () => {
    show([job('ep1', {})], null)
    expect(heading()).toBe('1 file')
    await act(() => i18n.changeLanguage('pt-BR'))
    expect(heading()).toBe('1 arquivo')
  })

  it('a stored name is shown as is', async () => {
    await i18n.changeLanguage('pt-BR')
    show([job('ep1', {})], '1 file')
    expect(heading()).toBe('1 file')
  })
})

describe('batch cost review', () => {
  it('counts each file with the same names as the single review', () => {
    show([
      job('ep1', {
        total: 389,
        cached: 58,
        toTranslate: 308,
        copies: 23,
        chunks: 11,
        skipped: 22,
        untranslated: 1
      })
    ])
    expect(
      screen.getByText(
        '412 lines in the file · 22 nothing to translate · 1 kept as is · 58 from the cache · 23 repeats · 308 sent to the AI · 11 requests'
      )
    ).toBeTruthy()
  })

  it('says why a file sends nothing, and when the cache was ignored', () => {
    show([
      job('cached', { total: 10, cached: 10 }),
      job('empty', { skipped: 4 }),
      job('skip', { total: 10, toTranslate: 10, chunks: 1 }, 'skip')
    ])
    expect(screen.getByText('All cached')).toBeTruthy()
    expect(screen.getByText('Nothing to send')).toBeTruthy()
    expect(
      screen.getByText('10 lines in the file · 10 sent to the AI · 1 request · Cache ignored')
    ).toBeTruthy()
  })

  it('shows money in the app language', async () => {
    await i18n.changeLanguage('pt-BR')
    show([job('ep1', { total: 1, toTranslate: 1, chunks: 1 })])
    expect(screen.getByText('US$ 0,040 – 0,060')).toBeTruthy()
    expect(screen.getByText(/US\$ 0,100 – 1\.234,50/)).toBeTruthy()
  })
})
