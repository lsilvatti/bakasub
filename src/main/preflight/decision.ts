import type { PreflightEstimate } from '../../shared/ipc-contract'
import type { JobSpec } from '../jobs/job-spec'

export type PreflightDecision = PreflightEstimate['decision']

export interface DecisionInput {
  readonly spec: JobSpec
  readonly estimate: Pick<PreflightEstimate, 'cost' | 'freeQuota'>
  /** `preflight.autoConfirmBelowUsd`. */
  readonly threshold: number
  /** Nova tentativa de algumas falas: o custo sempre aparece antes (ver `jobs:retry-lines`). */
  readonly retry?: boolean
  /** Refeito pela revisão (troca de cache ou de modelo): volta a parar. */
  readonly reviewing?: boolean
  /** Estimativa já aceita antes (retry do que não terminou): não pergunta de novo. */
  readonly preconfirmed?: boolean
}

/**
 * Se o job para na revisão de custo antes de traduzir. Uma regra só para o job (`preflight.step`)
 * e para o rótulo do botão do assistente (`StartPreview`), que precisa dizer o que vai acontecer.
 */
export function preflightDecision(i: DecisionInput): PreflightDecision {
  const { spec } = i
  if (spec.kind !== 'translate' && spec.kind !== 'pipeline') return 'auto-confirmed'
  const confirm = spec.confirmBeforeTranslate || !!i.retry
  // Arquivo de um lote: o limite vale para o total, que o lote decide quando todos estiverem prontos.
  const deferred = spec.deferConfirmToBatch === true
  const cost = i.estimate.cost
  // Limite 0 (padrão): só custo zero (tudo em cache, ou modelo free) segue sozinho.
  const cheap = cost !== null && (cost.high < i.threshold || cost.high === 0)
  // Cota free insuficiente: custo zero não pode confirmar sozinho (o usuário precisa ver o aviso).
  const shortQuota = i.estimate.freeQuota?.enough === false
  if (!confirm || (cheap && !deferred && !shortQuota && !i.reviewing)) return 'auto-confirmed'
  return i.preconfirmed && !shortQuota ? 'confirmed' : 'needs-confirmation'
}
