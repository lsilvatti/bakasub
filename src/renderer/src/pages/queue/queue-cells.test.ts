import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import type { Job } from '@shared/ipc-contract'
import { applyJobProgress } from '@renderer/data/jobs'
import { qk } from '@renderer/data/query-keys'
import { costOf, elapsedMs, formatElapsed, linesOf } from './queue-cells'

const job = (id: string, over: Partial<Job> = {}): Job => ({
  id,
  kind: 'pipeline',
  batchId: null,
  status: 'queued',
  step: null,
  source: `${id}.mkv`,
  progress: { step: null },
  result: null,
  error: null,
  attempt: 1,
  createdAt: '',
  updatedAt: '',
  startedAt: null,
  finishedAt: null,
  ...over
})

describe('queue cells', () => {
  it('cost is unknown (not zero) until something is reported', () => {
    expect(costOf(job('a'))).toBeUndefined()
    expect(costOf(job('a', { progress: { step: null, cost: 0 } }))).toBe(0)
  })

  it('lines stay unknown until the total is, then follow the translation', () => {
    expect(linesOf(job('a'))).toEqual({})
    const running = job('a', {
      status: 'running',
      progress: { step: 'translate', translation: { done: 3, total: 10, cached: 0 } }
    })
    expect(linesOf(running)).toEqual({ done: 3, total: 10 })
    expect(linesOf({ ...running, status: 'completed' })).toEqual({ total: 10 })
    // `total: 0` is "not known yet" while the job is still preparing.
    expect(
      linesOf(job('a', { progress: { step: null, translation: { done: 0, total: 0, cached: 0 } } }))
    ).toEqual({})
  })

  it('time runs while running and is the duration once finished', () => {
    const start = '2026-01-01T00:00:00.000Z'
    const t0 = Date.parse(start)
    expect(elapsedMs(job('a'), t0)).toBeNull()
    expect(elapsedMs(job('a', { status: 'running', startedAt: start }), t0 + 65_000)).toBe(65_000)
    const done = job('a', {
      status: 'completed',
      startedAt: start,
      finishedAt: '2026-01-01T00:04:12.000Z'
    })
    expect(formatElapsed(elapsedMs(done, Date.now())!)).toBe('4:12')
    expect(formatElapsed(3_725_000)).toBe('1:02:05')
    expect(elapsedMs({ ...done, finishedAt: null }, Date.now())).toBeNull()
  })

  it('a progress event replaces only its own job, so the other rows keep their reference', () => {
    const qc = new QueryClient()
    const a = job('a', { status: 'running' })
    const b = job('b', { status: 'running' })
    qc.setQueryData<Job[]>(qk.jobs.list(), [a, b])
    applyJobProgress(qc, { id: 'a', status: 'running', progress: { step: 'translate', cost: 1 } })
    const [na, nb] = qc.getQueryData<Job[]>(qk.jobs.list())!
    expect(na).not.toBe(a)
    expect(nb).toBe(b)
  })
})
