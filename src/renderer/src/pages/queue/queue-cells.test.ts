import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import type { Job } from '@shared/ipc-contract'
import { applyJobProgress } from '@renderer/data/jobs'
import { qk } from '@renderer/data/query-keys'
import {
  batchElapsedMs,
  batchView,
  costOf,
  elapsedMs,
  formatElapsed,
  linesOf,
  queueEntries
} from './queue-cells'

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

  it('no time while a running job waits for its turn to extract', () => {
    const start = '2026-01-01T00:00:00.000Z'
    const waiting = job('a', {
      status: 'running',
      startedAt: start,
      progress: { step: 'extract', queued: true }
    })
    expect(elapsedMs(waiting, Date.parse(start) + 30_000)).toBeNull()
  })

  it('a progress event that restarts the work moves the start', () => {
    const qc = new QueryClient()
    qc.setQueryData(qk.jobs.list(), [job('a', { status: 'running', startedAt: 'old' })])
    applyJobProgress(qc, {
      id: 'a',
      status: 'running',
      progress: { step: 'extract', stepFraction: 0 },
      startedAt: 'new'
    })
    expect(qc.getQueryData<Job[]>(qk.jobs.list())![0].startedAt).toBe('new')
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

describe('batches in the queue', () => {
  const at = (min: number): string => new Date(Date.UTC(2026, 0, 1, 10, min)).toISOString()
  const t0 = Date.parse(at(0))

  it('groups the jobs of a batch where its first job is', () => {
    const e = queueEntries([
      job('a'),
      job('b1', { batchId: 'B' }),
      job('c'),
      job('b2', { batchId: 'B' })
    ])
    expect(e.map((x) => (x.kind === 'job' ? x.job.id : x.jobs.map((j) => j.id).join('+')))).toEqual(
      ['a', 'b1+b2', 'c']
    )
  })

  it('time runs from the first start to the last end, or to now while a file runs', () => {
    const done = job('d', { status: 'completed', startedAt: at(0), finishedAt: at(5) })
    const later = job('l', { status: 'completed', startedAt: at(3), finishedAt: at(12) })
    expect(batchElapsedMs([done, later, job('q')], 0)).toBe(12 * 60_000)
    const run = job('r', { status: 'running', startedAt: at(4) })
    expect(batchElapsedMs([done, run], t0 + 20 * 60_000)).toBe(20 * 60_000)
    expect(batchElapsedMs([job('q')], t0)).toBeNull()
  })

  it('opens on the files that need the user; the choice and the selected file win', () => {
    const jobs = [
      job('ok', { status: 'completed' }),
      job('ask', { status: 'awaiting-confirmation' }),
      job('bad', { status: 'failed' })
    ]
    const ids = (v: ReturnType<typeof batchView>): string[] => v.shown.map((j) => j.id)
    expect(ids(batchView(jobs, undefined, undefined))).toEqual(['ask', 'bad'])
    expect(batchView(jobs, undefined, undefined).hidden).toBe(1)
    expect(batchView([jobs[0]], undefined, undefined).view).toBe('closed')
    expect(ids(batchView(jobs, 'closed', undefined))).toEqual([])
    expect(batchView(jobs, 'closed', 'ok').view).toBe('all')
    expect(batchView(jobs, undefined, 'ok').hidden).toBe(0)
  })
})
