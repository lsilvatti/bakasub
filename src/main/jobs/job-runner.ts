import type { JobProgress, JobResult, JobStep, JobWarning } from '../../shared/ipc-contract'
import { isStepComplete, type Artifacts } from './artifacts'
import type { JobSpec } from './job-spec'
import { lineRetryResult } from './line-retry'
import { mp4Notices } from './mp4-notices'
import { planFor, STEPS } from './plan'
import type { StepDeps } from './step-context'

export interface RunHooks {
  readonly signal: AbortSignal
  /** Persists the current step before executing it. */
  onStep(step: JobStep): Promise<void>
  /** Persists artifacts after each completed step (used to resume retries). */
  onArtifacts(artifacts: Artifacts): Promise<void>
  onProgress(progress: JobProgress): void
  /**
   * Checked before translation: returns `true` if the cache group's first file has not persisted
   * its translation yet (see `warmup.ts`), pausing the job back to the queue with prior steps saved.
   */
  holdBeforeTranslate?(): Promise<boolean>
  /** Checked right before translation starts: number of queue slots it may use (`warmupLaneShare`; defaults to 1). */
  laneShare?(): Promise<number>
}

export interface RunOutcome {
  readonly status: 'completed' | 'completed-with-warnings' | 'awaiting-confirmation' | 'held'
  readonly result: JobResult
}

/** Step failure carrying the failing step and partial result (e.g., spend already incurred). */
export class StepFailure extends Error {
  constructor(
    readonly step: JobStep,
    override readonly cause: unknown,
    readonly partial: JobResult
  ) {
    super(cause instanceof Error ? cause.message : String(cause))
    this.name = 'StepFailure'
  }
}

/**
 * Runs the steps of a single job, resuming from the first step whose artifact is missing or stale.
 * Decoupled from queue, database, and IPC via `hooks`.
 */
export class JobRunner {
  constructor(private readonly deps: StepDeps) {}

  async run(
    input: { spec: JobSpec; artifacts: Artifacts; workDir: string },
    hooks: RunHooks
  ): Promise<RunOutcome> {
    const plan = planFor(input.spec)
    const artifacts: Artifacts = structuredClone(input.artifacts)

    let start = 0
    while (start < plan.length && (await isStepComplete(plan[start], artifacts))) start++
    // Discard artifacts from the first incomplete step onward so they re-run cleanly.
    for (const step of plan.slice(start)) delete artifacts[step]

    const warnings: JobWarning[] = []
    let usage: JobResult['usage'] = artifacts.translate?.usage
    const partial = (): JobResult =>
      this.result(artifacts, [...mp4Notices(input.spec, artifacts), ...warnings], usage)

    for (const step of plan.slice(start)) {
      // Preflight requires confirmation: stop here to release the slot; `jobs:confirm` resumes.
      if (step === 'translate' && artifacts.preflight?.estimate.decision === 'needs-confirmation')
        return { status: 'awaiting-confirmation', result: partial() }
      // Batch warmup: release the slot and wait in the queue for the group's first file.
      if (step === 'translate' && (await hooks.holdBeforeTranslate?.()))
        return { status: 'held', result: partial() }
      const laneShare = step === 'translate' ? await hooks.laneShare?.() : undefined
      await hooks.onStep(step)
      hooks.onProgress({ step })
      try {
        await STEPS[step]({
          spec: input.spec,
          workDir: input.workDir,
          artifacts,
          signal: hooks.signal,
          deps: this.deps,
          ...(laneShare && laneShare > 1 ? { laneShare } : {}),
          progress: (p) => hooks.onProgress({ step, ...p }),
          warn: (m) => warnings.push(m),
          recordUsage: (u) => {
            usage = u
          }
        })
      } catch (err) {
        throw new StepFailure(step, err, partial())
      }
      await hooks.onArtifacts(artifacts)
    }

    // Line retry: merge the patched outcome into the original file result (see `lineRetryResult`).
    const result = artifacts.patch ? lineRetryResult(artifacts.patch, partial()) : partial()
    if (artifacts.patch) {
      // Outputs replaced: clear `patch` so any future retry starts from the updated file.
      delete artifacts.patch
      await hooks.onArtifacts(artifacts)
    }
    const warned = result.warnings.length > 0 || (result.failedLines?.length ?? 0) > 0
    return { status: warned ? 'completed-with-warnings' : 'completed', result }
  }

  private result(a: Artifacts, warnings: JobWarning[], usage: JobResult['usage']): JobResult {
    return {
      outputs: [...(a.write?.outputs ?? []), ...(a.mux ? [a.mux.output] : [])],
      // Single subtitle written by `translate`/`pipeline`; `extract` writes multiple tracks into `outputs`.
      ...(a.write && a.translate && a.write.outputs[0] ? { subtitle: a.write.outputs[0] } : {}),
      warnings: [...warnings],
      ...(usage ? { usage } : {}),
      ...(a.translate
        ? {
            cache: a.translate.cache,
            failedLines: a.translate.failedLines,
            ...(a.translate.consistency ? { consistency: a.translate.consistency } : {}),
            ...(a.translate.cleanup ? { cleanup: a.translate.cleanup } : {})
          }
        : {}),
      ...(a.preflight ? { preflight: a.preflight.estimate } : {})
    }
  }
}
