import type { PreflightEstimate } from '../../shared/ipc-contract'
import type { JobSpec } from '../jobs/job-spec'

export type PreflightDecision = PreflightEstimate['decision']

export interface DecisionInput {
  readonly spec: JobSpec
  readonly estimate: Pick<PreflightEstimate, 'cost' | 'freeQuota'>
  /** `preflight.autoConfirmBelowUsd`. */
  readonly threshold: number
  /** Retry of specific lines: cost is always shown first (see `jobs:retry-lines`). */
  readonly retry?: boolean
  /** Recomputed from the review screen (cache or model change): must pause again. */
  readonly reviewing?: boolean
  /** Estimate already accepted earlier (resuming an unfinished job): do not prompt again. */
  readonly preconfirmed?: boolean
}

/**
 * Determines whether the job pauses for cost review before translating. Shared by both the job
 * runner (`preflight.step`) and the wizard's action label (`StartPreview`).
 */
export function preflightDecision(i: DecisionInput): PreflightDecision {
  const { spec } = i
  if (spec.kind !== 'translate' && spec.kind !== 'pipeline') return 'auto-confirmed'
  const confirm = spec.confirmBeforeTranslate || !!i.retry
  // Batch file: the threshold applies to the batch total once all files are estimated.
  const deferred = spec.deferConfirmToBatch === true
  const cost = i.estimate.cost
  // Threshold 0 (default): only zero cost (fully cached or free model) proceeds automatically.
  const cheap = cost !== null && (cost.high < i.threshold || cost.high === 0)
  // Insufficient free quota: zero cost cannot auto-confirm (user must see the warning).
  const shortQuota = i.estimate.freeQuota?.enough === false
  if (!confirm || (cheap && !deferred && !shortQuota && !i.reviewing)) return 'auto-confirmed'
  return i.preconfirmed && !shortQuota ? 'confirmed' : 'needs-confirmation'
}
