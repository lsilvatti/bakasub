import type { Job, JobStep } from '@shared/ipc-contract'
import { isTerminal } from '@renderer/data/jobs'

/**
 * Rough share of a job's wall time per step: translation dominates; extracting a big remux is
 * the next longest. Steps left out of a kind do not count and the rest is renormalized.
 */
const WEIGHT: Record<Exclude<JobStep, 'preflight'>, number> = {
  probe: 2,
  extract: 15,
  translate: 68,
  validate: 2,
  write: 3,
  mux: 7
}

/**
 * The steps that move the progress bar. In a translation, everything before the translation
 * itself is preparation for the cost review: nothing the user asked for is done yet.
 */
const STEPS_OF: Record<Job['kind'], readonly (keyof typeof WEIGHT)[]> = {
  pipeline: ['translate', 'validate', 'write', 'mux'],
  translate: ['translate', 'validate', 'write'],
  extract: ['probe', 'extract', 'write'],
  mux: ['mux']
}

const succeeded = (j: Job): boolean =>
  j.status === 'completed' || j.status === 'completed-with-warnings'

/**
 * 0..1 for one job: 1 only with a result. Waiting (queue or confirmation) and ending without a
 * result (failed, cancelled, interrupted) are not progress.
 */
export function jobFraction(j: Job): number {
  if (succeeded(j)) return 1
  if (j.status !== 'running') return 0
  const steps: readonly (JobStep | null)[] = STEPS_OF[j.kind]
  const i = steps.indexOf(j.step)
  if (i === -1) return 0
  const weights = STEPS_OF[j.kind].map((s) => WEIGHT[s])
  const sum = (list: number[]): number => list.reduce((n, w) => n + w, 0)
  const p = j.progress
  const tr = p.translation
  const inStep = j.step === 'translate' && tr && tr.total > 0 ? tr.done / tr.total : p.stepFraction
  return (
    (sum(weights.slice(0, i)) + weights[i] * Math.min(1, Math.max(0, inStep ?? 0))) / sum(weights)
  )
}

export const batchFraction = (jobs: readonly Job[]): number =>
  jobs.length ? jobs.reduce((n, j) => n + jobFraction(j), 0) / jobs.length : 0

/** Files that ended with a result: what "N of M completed" counts. */
export const finishedCount = (jobs: readonly Job[]): number => jobs.filter(succeeded).length

/** Before the cost is known: queued, or running a step that comes before the translation. */
const PRE_TRANSLATION: ReadonlySet<JobStep | null> = new Set([
  null,
  'probe',
  'extract',
  'preflight'
])
const estimating = (j: Job): boolean =>
  j.status === 'queued' || (j.status === 'running' && PRE_TRANSLATION.has(j.step))

/**
 * Where the batch is after "Start":
 * - `review`: some file still being prepared/estimated or waiting for the user's OK (also while
 *   the jobs of a new batch have not arrived);
 * - `run`: every file confirmed (translating or done);
 * - `done`: every file ended;
 * - `cancelled`: every file ended because it was cancelled.
 */
export type BatchPhase = 'review' | 'run' | 'done' | 'cancelled'

export function batchPhase(jobs: readonly Job[]): BatchPhase {
  if (!jobs.length) return 'review'
  if (jobs.every((j) => j.status === 'cancelled')) return 'cancelled'
  if (jobs.every((j) => isTerminal(j.status))) return 'done'
  // Only files that will stop for confirmation hold the batch in review.
  if (jobs.some((j) => j.status === 'awaiting-confirmation')) return 'review'
  if (jobs.some((j) => j.progress.translation || isTerminal(j.status))) return 'run'
  return jobs.some(estimating) ? 'review' : 'run'
}

const reachedTranslation = (j: Job): boolean =>
  succeeded(j) || !!j.progress.translation || !PRE_TRANSLATION.has(j.step)

/**
 * The current step of the step bar after "Start". A batch that ended stays where it stopped:
 * on the cost review when no file got as far as the translation.
 */
export function batchRunStep(jobs: readonly Job[]): 'review' | 'run' {
  const phase = batchPhase(jobs)
  if (phase === 'review' || phase === 'run') return phase
  return jobs.some(reachedTranslation) ? 'run' : 'review'
}

export interface BatchCounts {
  estimating: number
  awaiting: number
  translating: number
  done: number
  /** Failed or interrupted. */
  failed: number
  cancelled: number
}

export function batchCounts(jobs: readonly Job[]): BatchCounts {
  const c: BatchCounts = {
    estimating: 0,
    awaiting: 0,
    translating: 0,
    done: 0,
    failed: 0,
    cancelled: 0
  }
  for (const j of jobs) {
    if (j.status === 'awaiting-confirmation') c.awaiting++
    else if (estimating(j)) c.estimating++
    else if (j.status === 'running') c.translating++
    else if (succeeded(j)) c.done++
    else if (j.status === 'cancelled') c.cancelled++
    else c.failed++
  }
  return c
}
