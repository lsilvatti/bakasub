// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@renderer/i18n'
import type { Batch, Job, PreflightEstimate } from '@shared/ipc-contract'
import { BatchDetail, BatchRun } from './batch-detail'

const state = vi.hoisted(() => ({
  batch: undefined as Batch | undefined,
  jobs: [] as Job[]
}))
type Callbacks = { onSuccess?: () => void; onError?: (e: Error) => void }
const action = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }))
const removeBatch = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }))
vi.mock('@renderer/data/batches', () => ({
  useBatch: () => ({ data: state.batch }),
  useBatchAction: () => action,
  useRemoveBatch: () => removeBatch
}))
const setMemory = vi.hoisted(() => ({ mutate: vi.fn(), isPending: false }))
vi.mock('@renderer/data/jobs', async (original) => ({
  ...(await original<typeof import('@renderer/data/jobs')>()),
  useJobs: () => ({ data: state.jobs }),
  useSetBatchMemory: () => setMemory
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>
}))

afterEach(async () => {
  cleanup()
  action.mutate.mockReset()
  removeBatch.mutate.mockReset()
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

const show = (
  jobs: Job[],
  name: string | null = 'anime',
  cost: { low: number; high: number } | null = { low: 0.1, high: 1234.5 },
  repeated = 0,
  onAdjust?: (reviewed: readonly Job[]) => void
): void => {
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
      repeated,
      cost,
      approximate: false
    }
  }
  render(
    <BatchDetail
      id="b1"
      jobs={jobs}
      phase="review"
      onAnother={() => undefined}
      onAdjust={onAdjust}
    />
  )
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

  it('totals the cost and the lines once, above the files', () => {
    show([
      job('ep1', { total: 10, toTranslate: 6, cached: 3, copies: 1, chunks: 1 }),
      job('ep2', { total: 5, toTranslate: 2, cached: 3, chunks: 1 })
    ])
    expect(screen.getByText('US$ 0.100 – 1,234.50')).toBeTruthy()
    expect(screen.getByText('8 lines go to the AI · 6 from the cache · 1 repeat')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Translate all' })).toBeTruthy()
    // Nothing is translating yet: no progress to show, and each file appears once.
    expect(screen.queryByRole('progressbar')).toBeNull()
    expect(screen.getAllByTitle('/anime/ep1.srt')).toHaveLength(1)
  })

  it('lines another file already sends are their own part of the total, once', async () => {
    const files = [
      job('ep1', { total: 100, toTranslate: 100, chunks: 4 }),
      job('ep2', { total: 100, toTranslate: 100, chunks: 4 })
    ]
    show(files, 'anime', { low: 0.1, high: 0.2 }, 30)
    // 100 + 100 = 170 to the AI + 30 repeated in the batch.
    expect(screen.getByText('170 lines go to the AI · 30 repeated in the batch')).toBeTruthy()
    // Each file alone is unchanged.
    expect(screen.getAllByText(/100 sent to the AI/)).toHaveLength(2)
    cleanup()
    await i18n.changeLanguage('pt-BR')
    show(files, 'anime', { low: 0.1, high: 0.2 }, 30)
    expect(screen.getByText('170 falas vão para a IA · 30 repetidas no lote')).toBeTruthy()
  })

  it('everything cached: no cost, and the button creates the subtitles', () => {
    show([job('ep1', { total: 10, cached: 10 }), job('ep2', { total: 4, cached: 4 })])
    expect(
      screen.getByText('All 14 lines are already translated. Nothing goes to the AI, at no cost.')
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Create subtitles' })).toBeTruthy()
    expect(screen.queryByText(/US\$/)).toBeNull()
  })

  it('a free model and a variable price are named instead of a total', () => {
    const free = job('ep1', { total: 1, toTranslate: 1, chunks: 1 })
    free.result!.preflight!.model.pricing = { prompt: 0, completion: 0 }
    show([free], 'anime', { low: 0, high: 0 })
    expect(screen.getAllByText('Free').length).toBeGreaterThan(0)
    cleanup()
    const dynamic = job('ep1', { total: 1, toTranslate: 1, chunks: 1 })
    dynamic.result!.preflight!.cost = null
    dynamic.result!.preflight!.model.pricing = null
    show([dynamic], 'anime', null)
    expect(screen.getAllByText('Variable price').length).toBeGreaterThan(0)
  })

  it('translates every file again without the cache', async () => {
    show([
      job('ep1', { total: 10, cached: 10 }),
      job('ep2', { total: 4, toTranslate: 4, chunks: 1 })
    ])
    await userEvent.click(screen.getByRole('button', { name: 'Translate again without the cache' }))
    expect(setMemory.mutate.mock.calls[0][0]).toEqual({ ids: ['ep1', 'ep2'], memory: 'skip' })
  })

  it('offers to use the cache again when it was ignored', async () => {
    setMemory.mutate.mockClear()
    show([job('ep1', { total: 4, toTranslate: 4, chunks: 1 }, 'skip')])
    await userEvent.click(screen.getByRole('button', { name: 'Use the cache' }))
    expect(setMemory.mutate.mock.calls[0][0]).toEqual({ ids: ['ep1'], memory: 'use' })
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

  it('counts what the cleanup removed and changed in each file', () => {
    const cleaned = job('ep1', { total: 10, toTranslate: 10, chunks: 1 })
    cleaned.result!.preflight!.cleanup = { removedCues: 2, changedCues: 1 }
    show([cleaned])
    expect(
      screen.getByText(
        '12 lines in the file · 2 removed by cleanup · 10 sent to the AI · 1 line changed by cleanup · 1 request'
      )
    ).toBeTruthy()
  })

  it('shows money in the app language', async () => {
    await i18n.changeLanguage('pt-BR')
    show([job('ep1', { total: 1, toTranslate: 1, chunks: 1 })])
    expect(screen.getByText('US$ 0,040 – 0,060')).toBeTruthy()
    expect(screen.getByText('US$ 0,100 – 1.234,50')).toBeTruthy()
  })
})

describe('batch run', () => {
  const run = (jobs: Job[]): void => {
    state.jobs = jobs
    state.batch = {
      id: 'b1',
      name: null,
      kind: 'translate',
      root: null,
      createdAt: '',
      total: jobs.length,
      counts: {},
      state: jobs.every((j) => j.status === 'cancelled') ? 'finished' : 'active'
    }
    render(<BatchRun id="b1" onAnother={() => undefined} />)
  }
  const bar = (): string | null => screen.getByRole('progressbar').getAttribute('aria-valuenow')

  it('is the batch screen: no step bar, only the cost review and the progress', () => {
    run([job('ep1', {})])
    expect(screen.queryByRole('list', { name: 'Steps' })).toBeNull()
    expect(screen.queryByRole('button', { name: /Review cost/ })).toBeNull()
    expect(screen.getByRole('region', { name: 'Batch' })).toBeTruthy()
    expect(screen.queryByRole('progressbar')).toBeNull()
  })

  it('cancelled before the confirmation: says cancelled, with nothing completed', async () => {
    await i18n.changeLanguage('pt-BR')
    run([{ ...job('ep1', {}), status: 'cancelled' }])
    expect(screen.getByText('Lote cancelado.')).toBeTruthy()
    expect(screen.queryByText('Lote concluído.')).toBeNull()
    expect(screen.getByText('0 de 1 concluído')).toBeTruthy()
    expect(screen.getByText('1 cancelado')).toBeTruthy()
    expect(bar()).toBe('0')
  })

  it('partly cancelled: ends as finished, counting only the completed files', () => {
    run([
      { ...job('ep1', {}), status: 'completed', step: null },
      { ...job('ep2', {}), status: 'cancelled' }
    ])
    expect(screen.getByText('Batch done.')).toBeTruthy()
    expect(screen.getByText('1 of 2 done')).toBeTruthy()
    expect(screen.getByText('1 cancelled')).toBeTruthy()
    expect(bar()).toBe('50')
  })
})

describe('batch cost review: partial total', () => {
  const queued = (id: string): Job => ({
    ...job(id, {}),
    status: 'queued',
    step: null,
    progress: { step: null },
    result: null
  })

  it('cannot confirm while a file is still being estimated, and says why', async () => {
    show([job('ep1', { total: 4, toTranslate: 4, chunks: 1 }), queued('ep2')])
    const confirm = screen.getByRole('button', { name: 'Translate all' }) as HTMLButtonElement
    expect(confirm.disabled).toBe(true)
    const pending = screen.getByRole('status')
    expect(pending.textContent).toBe(
      '1 file still being prepared. It shows up here, and you can confirm, once its estimate is ready.'
    )
    expect(confirm.getAttribute('aria-describedby')).toBe(pending.id)
    cleanup()
    await i18n.changeLanguage('pt-BR')
    show([job('ep1', { total: 4, toTranslate: 4, chunks: 1 }), queued('ep2'), queued('ep3')])
    expect(
      screen.getByText(
        '2 arquivos ainda em preparação. Eles aparecem aqui, e dá para confirmar, quando as estimativas ficarem prontas.'
      )
    ).toBeTruthy()
    expect(
      (screen.getByRole('button', { name: 'Traduzir todos' }) as HTMLButtonElement).disabled
    ).toBe(true)
  })

  it('confirms once every file has its estimate', async () => {
    show([job('ep1', { total: 4, toTranslate: 4, chunks: 1 })])
    await userEvent.click(screen.getByRole('button', { name: 'Translate all' }))
    expect(action.mutate.mock.calls[0][0]).toEqual({ id: 'b1', action: 'confirm' })
  })
})

describe('batch cost review: back to adjust', () => {
  it('drops the batch, then goes back to the wizard with the reviewed files', async () => {
    const onAdjust = vi.fn()
    action.mutate.mockImplementation((_v, cb: Callbacks) => cb.onSuccess?.())
    removeBatch.mutate.mockImplementation((_v, cb: Callbacks) => cb.onSuccess?.())
    const files = [job('ep1', { total: 4, toTranslate: 4, chunks: 1 }, 'skip')]
    show(files, 'anime', { low: 0.1, high: 0.2 }, 0, onAdjust)
    await userEvent.click(screen.getByRole('button', { name: 'Back to adjust' }))
    expect(action.mutate.mock.calls[0][0]).toEqual({ id: 'b1', action: 'cancel' })
    expect(removeBatch.mutate.mock.calls[0][0]).toBe('b1')
    expect(onAdjust).toHaveBeenCalledWith(files)
  })

  it('a failure keeps the batch on screen and says what happened', async () => {
    const onAdjust = vi.fn()
    action.mutate.mockImplementation((_v, cb: Callbacks) => cb.onError?.(new Error('boom')))
    show([job('ep1', { total: 4, toTranslate: 4, chunks: 1 })], 'anime', undefined, 0, onAdjust)
    await userEvent.click(screen.getByRole('button', { name: 'Back to adjust' }))
    expect(onAdjust).not.toHaveBeenCalled()
    expect(removeBatch.mutate).not.toHaveBeenCalled()
    expect(
      (screen.getByRole('button', { name: 'Translate all' }) as HTMLButtonElement).disabled
    ).toBe(false)
  })

  it('is not offered once a file was translated or retried', async () => {
    await i18n.changeLanguage('pt-BR')
    const onAdjust = vi.fn()
    show([job('ep1', { total: 4, toTranslate: 4, chunks: 1 })], 'anime', undefined, 0, onAdjust)
    expect(screen.getByRole('button', { name: 'Voltar e ajustar' })).toBeTruthy()
    cleanup()
    show(
      [
        job('ep1', { total: 4, toTranslate: 4, chunks: 1 }),
        { ...job('ep2', {}), status: 'completed', step: null }
      ],
      'anime',
      undefined,
      0,
      onAdjust
    )
    expect(screen.queryByRole('button', { name: 'Voltar e ajustar' })).toBeNull()
    cleanup()
    show(
      [{ ...job('ep1', { total: 4, toTranslate: 4, chunks: 1 }), attempt: 2 }],
      'anime',
      undefined,
      0,
      onAdjust
    )
    expect(screen.queryByRole('button', { name: 'Voltar e ajustar' })).toBeNull()
  })
})

describe('batch run: retry the failed files', () => {
  const run = (jobs: Job[]): void => {
    state.jobs = jobs
    state.batch = {
      id: 'b1',
      name: null,
      kind: 'translate',
      root: null,
      createdAt: '',
      total: jobs.length,
      counts: {},
      state: jobs.every((j) => isDone(j)) ? 'finished' : 'active'
    }
    render(<BatchRun id="b1" onAnother={() => undefined} />)
  }
  const isDone = (j: Job): boolean =>
    ['completed', 'completed-with-warnings', 'failed', 'cancelled', 'interrupted'].includes(
      j.status
    )
  const ended = (id: string, status: Job['status']): Job => ({
    ...job(id, {}),
    status,
    step: null
  })

  it('retries only the failed and interrupted files, in the same batch', async () => {
    run([ended('ep1', 'completed'), ended('ep2', 'failed'), ended('ep3', 'interrupted')])
    const retry = screen.getByRole('button', { name: 'Retry the 2 failed files' })
    await userEvent.click(retry)
    expect(action.mutate.mock.calls[0][0]).toEqual({ id: 'b1', action: 'retryFailed' })
  })

  it('is the main action once the batch ended, in both languages', async () => {
    await i18n.changeLanguage('pt-BR')
    run([ended('ep1', 'completed'), ended('ep2', 'failed')])
    expect(screen.getByRole('button', { name: 'Tentar de novo o arquivo que falhou' })).toBeTruthy()
  })

  it('is not offered without a failed file', () => {
    run([ended('ep1', 'completed'), ended('ep2', 'cancelled')])
    expect(screen.queryByRole('button', { name: /Retry/ })).toBeNull()
  })
})
