// @vitest-environment jsdom
import { act, cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@renderer/i18n'
import type { Batch, Job } from '@shared/ipc-contract'
import { SimpleBatchRun } from './simple-batch-run'

const batch: Batch = {
  id: 'b1',
  name: null,
  kind: 'extract',
  root: null,
  createdAt: '',
  total: 2,
  counts: {},
  state: 'active'
}
vi.mock('@renderer/data/batches', () => ({
  useBatch: () => ({ data: batch }),
  useBatchAction: () => ({ mutate: vi.fn(), isPending: false })
}))
const state = vi.hoisted(() => ({ jobs: [] as Job[] }))
vi.mock('@renderer/data/jobs', async (original) => ({
  ...(await original<typeof import('@renderer/data/jobs')>()),
  useJobs: () => ({ data: state.jobs })
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>
}))

afterEach(async () => {
  cleanup()
  state.jobs = []
  await i18n.changeLanguage('en')
})

describe('SimpleBatchRun title', () => {
  it('follows the UI language when the batch has no stored name', async () => {
    render(<SimpleBatchRun id="b1" ns="extractBatch" onAnother={() => undefined} />)
    const heading = screen.getByRole('heading', { level: 2 })
    expect(heading.textContent).toBe('2 files')
    await act(() => i18n.changeLanguage('pt-BR'))
    expect(heading.textContent).toBe('2 arquivos')
  })
})

const job = (id: string, status: Job['status']): Job => ({
  id,
  kind: 'extract',
  batchId: 'b1',
  status,
  step: null,
  source: `/anime/${id}.mkv`,
  progress: { step: null },
  result: null,
  error: null,
  attempt: 1,
  createdAt: '',
  updatedAt: '',
  startedAt: null,
  finishedAt: null
})

describe('SimpleBatchRun state', () => {
  it('a batch cancelled as a whole says so, with nothing completed', () => {
    state.jobs = [job('a', 'cancelled'), job('b', 'cancelled')]
    render(<SimpleBatchRun id="b1" ns="extractBatch" onAnother={() => undefined} />)
    expect(screen.getByText('Batch cancelled.')).toBeTruthy()
    expect(screen.getByText('0 of 2 completed')).toBeTruthy()
    expect(screen.getByText('2 cancelled')).toBeTruthy()
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('0')
  })

  it('counts failed and cancelled files apart', () => {
    state.jobs = [job('a', 'failed'), job('b', 'cancelled')]
    render(<SimpleBatchRun id="b1" ns="muxBatch" onAnother={() => undefined} />)
    expect(screen.getByText('Batch finished.')).toBeTruthy()
    expect(screen.getByText('1 failed')).toBeTruthy()
    expect(screen.getByText('1 cancelled')).toBeTruthy()
  })
})
