import { describe, expect, it } from 'vitest'
import type { Job } from '@shared/ipc-contract'
import {
  batchCounts,
  batchFraction,
  batchPhase,
  finishedCount,
  fileFraction,
  jobFraction
} from './batch-progress'

const job = (patch: Partial<Job>): Job => ({
  id: 'j',
  kind: 'pipeline',
  batchId: 'b',
  status: 'queued',
  step: null,
  source: 'a.mkv',
  progress: { step: null },
  result: null,
  error: null,
  attempt: 1,
  createdAt: '',
  updatedAt: '',
  startedAt: null,
  finishedAt: null,
  ...patch
})

const translating = (done: number): Job =>
  job({
    status: 'running',
    step: 'translate',
    progress: { step: 'translate', translation: { done, total: 100, cached: 0 } }
  })

const running = (kind: Job['kind'], step: Job['step'], stepFraction?: number): Job =>
  job({ kind, status: 'running', step, progress: { step, stepFraction } })
const awaiting = job({ status: 'awaiting-confirmation', step: 'preflight' })
const completed = job({ status: 'completed' })
const cancelled = job({ status: 'cancelled', step: 'preflight' })

describe('jobFraction', () => {
  it('moves from the translation to the finished file', () => {
    const values = [
      jobFraction(translating(10)),
      jobFraction(translating(90)),
      jobFraction(running('pipeline', 'mux', 0.5)),
      jobFraction(completed)
    ]
    expect(values[0]).toBeGreaterThan(0)
    expect(values.at(-1)).toBe(1)
    for (let i = 1; i < values.length; i++) expect(values[i]).toBeGreaterThan(values[i - 1])
    expect(jobFraction(job({ status: 'completed-with-warnings' }))).toBe(1)
  })

  it('does not count the preparation of a translation, nor the wait for confirmation', () => {
    for (const j of [
      job({}),
      running('pipeline', 'extract', 0.5),
      running('translate', 'preflight'),
      awaiting
    ])
      expect(jobFraction(j)).toBe(0)
  })

  it('counts the extraction when it is the job itself', () => {
    expect(jobFraction(running('extract', 'extract', 0.5))).toBeGreaterThan(0)
  })

  it('does not count a file that ended without a result', () => {
    for (const status of ['failed', 'cancelled', 'interrupted'] as const)
      expect(jobFraction(job({ status }))).toBe(0)
  })

  it('averages the batch', () => {
    expect(batchFraction([awaiting])).toBe(0)
    expect(batchFraction([cancelled])).toBe(0)
    expect(batchFraction([cancelled, completed])).toBe(0.5)
    expect(batchFraction([])).toBe(0)
  })

  it('counts as finished only the files with a result', () => {
    expect(
      finishedCount([
        completed,
        job({ status: 'completed-with-warnings' }),
        cancelled,
        job({ status: 'failed' }),
        awaiting
      ])
    ).toBe(2)
  })
})

describe('fileFraction', () => {
  it('a translation file extracting follows the extraction, not the batch bar', () => {
    expect(fileFraction(running('pipeline', 'extract', 0.4))).toBe(0.4)
    expect(jobFraction(running('pipeline', 'extract', 0.4))).toBe(0)
    // No amount reported (ffmpeg): indeterminate.
    expect(fileFraction(running('pipeline', 'extract'))).toBeUndefined()
  })

  it('steps on the bar keep the job fraction', () => {
    const j = running('pipeline', 'mux', 0.5)
    expect(fileFraction(j)).toBe(jobFraction(j))
    expect(fileFraction(running('extract', 'extract', 0.5))).toBe(
      jobFraction(running('extract', 'extract', 0.5))
    )
    expect(fileFraction(completed)).toBe(1)
  })
})

describe('batchPhase', () => {
  it('review while estimating or awaiting, then run, then done', () => {
    expect(batchPhase([job({}), running('pipeline', 'extract')])).toBe('review')
    expect(batchPhase([translating(5), awaiting])).toBe('review')
    expect(batchPhase([translating(5), job({})])).toBe('run')
    expect(batchPhase([completed, job({ status: 'failed' })])).toBe('done')
  })

  it('is cancelled only when every file was cancelled', () => {
    expect(batchPhase([cancelled, cancelled])).toBe('cancelled')
    expect(batchPhase([cancelled, completed])).toBe('done')
    expect(batchPhase([cancelled, awaiting])).toBe('review')
  })

  it('is still preparing while the jobs of a new batch have not arrived', () => {
    expect(batchPhase([])).toBe('review')
  })

  it('counts each state', () => {
    expect(
      batchCounts([
        job({}),
        awaiting,
        translating(1),
        job({ status: 'completed-with-warnings' }),
        job({ status: 'failed' }),
        job({ status: 'interrupted' }),
        cancelled
      ])
    ).toEqual({ estimating: 1, awaiting: 1, translating: 1, done: 1, failed: 2, cancelled: 1 })
  })
})
