import type { JobProgress, JobResult, JobStep, JobWarning } from '../../shared/ipc-contract'
import { isStepComplete, type Artifacts } from './artifacts'
import type { JobSpec } from './job-spec'
import { lineRetryResult } from './line-retry'
import { mp4Notices } from './mp4-notices'
import { planFor, STEPS } from './plan'
import type { StepDeps } from './step-context'

export interface RunHooks {
  readonly signal: AbortSignal
  /** Persistir a etapa corrente antes de executá-la. */
  onStep(step: JobStep): Promise<void>
  /** Persistir os artefatos após cada etapa concluída (base do retry). */
  onArtifacts(artifacts: Artifacts): Promise<void>
  onProgress(progress: JobProgress): void
  /**
   * Consultado antes da tradução: `true` = o 1º arquivo do grupo de cache do lote ainda não gravou
   * a dele (ver `warmup.ts`). O job para ali, com as etapas anteriores salvas, e volta à fila.
   */
  holdBeforeTranslate?(): Promise<boolean>
  /**
   * Consultado quando a tradução vai começar: vagas da fila que ela pode usar (`warmupLaneShare`).
   * Ausente = 1.
   */
  laneShare?(): Promise<number>
}

export interface RunOutcome {
  readonly status: 'completed' | 'completed-with-warnings' | 'awaiting-confirmation' | 'held'
  readonly result: JobResult
}

/** Falha numa etapa: carrega onde parou e o resultado parcial (ex.: custo já gasto). */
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
 * Executa as etapas de UM job, retomando da primeira etapa cujo artefato não confere (retry).
 * Não conhece fila, banco nem IPC: só `hooks`.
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
    // Tudo a partir da primeira etapa incompleta é refeito: artefatos posteriores são descartados.
    for (const step of plan.slice(start)) delete artifacts[step]

    const warnings: JobWarning[] = []
    let usage: JobResult['usage'] = artifacts.translate?.usage
    const partial = (): JobResult =>
      this.result(artifacts, [...mp4Notices(input.spec, artifacts), ...warnings], usage)

    for (const step of plan.slice(start)) {
      // Preflight pediu confirmação: encerra aqui (libera o slot); `jobs:confirm` retoma.
      if (step === 'translate' && artifacts.preflight?.estimate.decision === 'needs-confirmation')
        return { status: 'awaiting-confirmation', result: partial() }
      // Aquecimento do lote: libera o slot e espera na fila o 1º arquivo do grupo.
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

    // Nova tentativa de falas: o resultado é o do arquivo, atualizado (ver `lineRetryResult`).
    const result = artifacts.patch ? lineRetryResult(artifacts.patch, partial()) : partial()
    if (artifacts.patch) {
      // Saídas substituídas: a tentativa acabou (uma próxima parte do arquivo novo).
      delete artifacts.patch
      await hooks.onArtifacts(artifacts)
    }
    const warned = result.warnings.length > 0 || (result.failedLines?.length ?? 0) > 0
    return { status: warned ? 'completed-with-warnings' : 'completed', result }
  }

  private result(a: Artifacts, warnings: JobWarning[], usage: JobResult['usage']): JobResult {
    return {
      outputs: [...(a.write?.outputs ?? []), ...(a.mux ? [a.mux.output] : [])],
      // Legenda gravada por `translate`/`pipeline`; no `extract` são várias (ficam em `outputs`).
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
