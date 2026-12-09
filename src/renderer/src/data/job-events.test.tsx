// @vitest-environment jsdom
import type { ReactNode } from 'react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, renderHook, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Batch, Job } from '@shared/ipc-contract'
import { installFakeApi, ok } from '@renderer/test/fake-api'
import { historyArtwork } from '@renderer/components/media/history-backdrop'
import { batchStatuses, useBatch } from './batches'
import { applyJobProgress, selectAttentionCount, useJobEvents, useJobs } from './jobs'
import { qk } from './query-keys'

afterEach(cleanup)

const job = (status: Job['status'], over: Partial<Job> = {}): Job => ({
  id: 'j1',
  kind: 'pipeline',
  batchId: 'b1',
  status,
  step: 'preflight',
  source: 'a.mkv',
  progress: { step: 'preflight' },
  result: null,
  error: null,
  attempt: 1,
  createdAt: '',
  updatedAt: '',
  startedAt: null,
  finishedAt: null,
  ...over
})

function wrapper(qc: QueryClient): (props: { children: ReactNode }) => React.JSX.Element {
  return function Wrapper(props: { children: ReactNode }) {
    return <QueryClientProvider client={qc}>{props.children}</QueryClientProvider>
  }
}

const chunk = (id: string, done: number): Parameters<typeof applyJobProgress>[1] => ({
  id,
  status: 'running',
  progress: { step: 'translate', translation: { done, total: 10, cached: 0 } }
})

describe('useJobEvents', () => {
  it('refetches when a job starts awaiting confirmation (the estimate is not in the event)', () => {
    const fake = installFakeApi()
    const qc = new QueryClient()
    qc.setQueryData(qk.jobs.list(), [job('running')])
    const invalidate = vi.spyOn(qc, 'invalidateQueries')
    renderHook(() => useJobEvents(qc))

    fake.emit('jobs:progress', { id: 'j1', status: 'running', progress: { step: 'preflight' } })
    expect(invalidate).not.toHaveBeenCalled()

    fake.emit('jobs:progress', {
      id: 'j1',
      status: 'awaiting-confirmation',
      progress: { step: 'preflight' }
    })
    expect(invalidate).toHaveBeenCalledWith({ queryKey: qk.jobs.preflight('j1'), exact: true })
  })

  it('a finished job refetches the list and its own entries, not the other jobs', () => {
    const fake = installFakeApi()
    const qc = new QueryClient()
    const other = job('running', { id: 'j2' })
    qc.setQueryData(qk.jobs.list(), [job('running'), other])
    for (const id of ['j1', 'j2']) {
      qc.setQueryData(qk.jobs.detail(id), job('running', { id }))
      qc.setQueryData(qk.jobs.preflight(id), { estimate: null })
    }
    qc.setQueryData(qk.jobs.startPreview({ source: 'b.mkv' }), { needsReview: true })
    renderHook(() => useJobEvents(qc))

    fake.emit('jobs:progress', { id: 'j1', status: 'completed', progress: { step: null } })

    const stale = (key: readonly unknown[]): boolean | undefined =>
      qc.getQueryState(key)?.isInvalidated
    expect(stale(qk.jobs.list())).toBe(true)
    expect(stale(qk.jobs.detail('j1'))).toBe(true)
    expect(stale(qk.jobs.preflight('j1'))).toBe(true)
    expect(stale(qk.jobs.detail('j2'))).toBe(false)
    expect(stale(qk.jobs.preflight('j2'))).toBe(false)
    // Only marked stale (the Job Memory changed), never refetched by the event itself.
    expect(stale(qk.jobs.startPreview({ source: 'b.mkv' }))).toBe(true)
    expect(qc.getQueryState(qk.jobs.startPreview({ source: 'b.mkv' }))?.fetchStatus).toBe('idle')
  })

  it('a job failing does not touch the start previews', () => {
    const fake = installFakeApi()
    const qc = new QueryClient()
    qc.setQueryData(qk.jobs.list(), [job('running')])
    qc.setQueryData(qk.jobs.startPreview({ source: 'b.mkv' }), { needsReview: true })
    renderHook(() => useJobEvents(qc))

    fake.emit('jobs:progress', { id: 'j1', status: 'failed', progress: { step: null } })
    expect(qc.getQueryState(qk.jobs.startPreview({ source: 'b.mkv' }))?.isInvalidated).toBe(false)
  })
})

describe('useJobs with select', () => {
  it('a progress chunk re-renders the full list, not a selector whose value is unchanged', async () => {
    installFakeApi({
      jobs: {
        list: () => ok([job('running', { media: { backdropUrl: 'a.jpg' } as Job['media'] })])
      }
    })
    const qc = new QueryClient()
    let full = 0
    let artwork = 0
    let attention = 0
    const all = renderHook(() => (full++, useJobs()), { wrapper: wrapper(qc) })
    const art = renderHook(() => (artwork++, useJobs(historyArtwork)), { wrapper: wrapper(qc) })
    const att = renderHook(() => (attention++, useJobs(selectAttentionCount)), {
      wrapper: wrapper(qc)
    })
    await waitFor(() => {
      expect(all.result.current.data).toHaveLength(1)
      expect(art.result.current.data).toEqual(['a.jpg'])
      expect(att.result.current.data).toBe(0)
    })
    const before = { full, artwork, attention }
    const urls = art.result.current.data

    act(() => {
      applyJobProgress(qc, chunk('j1', 1))
      applyJobProgress(qc, chunk('j1', 2))
    })

    // Cache notifications are batched: wait for the full-list consumer, then compare.
    await waitFor(() => expect(full).toBeGreaterThan(before.full))
    expect(artwork).toBe(before.artwork)
    expect(attention).toBe(before.attention)
    expect(art.result.current.data).toBe(urls)
  })

  it('re-renders a selector when its value changes', async () => {
    installFakeApi({ jobs: { list: () => ok([job('running')]) } })
    const qc = new QueryClient()
    const { result } = renderHook(() => useJobs(selectAttentionCount), { wrapper: wrapper(qc) })
    await waitFor(() => expect(result.current.data).toBe(0))

    act(() => {
      applyJobProgress(qc, { id: 'j1', status: 'failed', progress: { step: null } })
    })
    await waitFor(() => expect(result.current.data).toBe(1))
  })
})

describe('useBatch', () => {
  const batch = { id: 'b1', total: 1 } as unknown as Batch

  it('keeps one cache entry per batch and refetches only when a job changes status', async () => {
    const get = vi.fn(() => ok(batch))
    installFakeApi({ jobs: { list: () => ok([job('queued')]) }, batches: { get } })
    const qc = new QueryClient()
    const { result } = renderHook(() => useBatch('b1'), { wrapper: wrapper(qc) })
    await waitFor(() => expect(result.current.data).toBe(batch))
    await waitFor(() => expect(qc.getQueryData(qk.jobs.list())).toBeDefined())
    const calls = get.mock.calls.length

    act(() => {
      applyJobProgress(qc, chunk('j1', 1))
      applyJobProgress(qc, chunk('j1', 2))
    })
    // queued → running: one refetch; the second chunk keeps the status.
    await waitFor(() => expect(get).toHaveBeenCalledTimes(calls + 1))

    act(() => {
      applyJobProgress(qc, chunk('j1', 3))
    })
    act(() => {
      applyJobProgress(qc, { id: 'j1', status: 'completed', progress: { step: null } })
    })
    await waitFor(() => expect(get).toHaveBeenCalledTimes(calls + 2))

    const entries = qc.getQueryCache().findAll({ queryKey: qk.batches.all })
    expect(entries.map((q) => q.queryKey)).toEqual([qk.batches.detail('b1')])
  })

  it('batchStatuses lists only the jobs of that batch', () => {
    const jobs = [job('running'), job('queued', { id: 'j2', batchId: 'b2' })]
    expect(batchStatuses(jobs, 'b1')).toBe('j1:running')
  })
})
