import type { Step } from '../step-context'
import { summarizePrompt } from './prompt-summary'
import { translationInput } from './translation-input'

/**
 * Estima tokens/custo antes de qualquer chamada ao LLM e decide se o job precisa de
 * confirmação. A decisão fica no artefato; o runner pausa antes de `translate`.
 */
export const preflightStep: Step = async (ctx) => {
  const input = await translationInput(ctx)
  const reviewing = ctx.artifacts.reestimate === true
  const preconfirmed = ctx.artifacts.preconfirmed === true
  const { estimate, coverage, sample } = await ctx.deps.preflight.run(
    {
      doc: input.doc,
      format: input.format,
      preset: input.preset,
      media: input.media,
      mediaScope: input.mediaScope,
      memory: input.memory,
      targetLang: input.targetLang,
      sourceLang: input.sourceLang,
      ...(input.retry ? { scope: input.retry.scope } : {})
    },
    ctx.signal
  )
  const translating = ctx.spec.kind === 'translate' || ctx.spec.kind === 'pipeline'
  // Nova tentativa de algumas falas: o custo sempre aparece antes (ver `jobs:retry-lines`).
  const confirm = translating ? ctx.spec.confirmBeforeTranslate || !!input.retry : false
  // Arquivo de um lote: o limite vale para o total, que o lote decide quando todos estiverem prontos.
  const deferred = translating && ctx.spec.deferConfirmToBatch === true
  const threshold = await ctx.deps.preflight.autoConfirmBelowUsd()
  // Limite 0 (padrão): só custo zero segue sozinho.
  const cheap =
    estimate.cost !== null && (estimate.cost.high < threshold || estimate.cost.high === 0)
  // Cota free insuficiente: custo zero não pode confirmar sozinho (o usuário precisa ver o aviso).
  const shortQuota = estimate.freeQuota?.enough === false
  if (shortQuota)
    ctx.warn({
      code: 'free-quota',
      requests: estimate.freeQuota!.requests,
      // `enough: false` is only decided with a known count.
      remaining: estimate.freeQuota!.remaining ?? 0
    })
  ctx.artifacts.preflight = {
    estimate: {
      ...estimate,
      // Nova tentativa: a conta é só das falas enviadas; a limpeza é da tradução do arquivo.
      ...(input.cleanup && !input.retry ? { cleanup: input.cleanup } : {}),
      ...(input.retry ? { lineRetry: true as const } : {}),
      decision:
        // Tudo em cache também para: a revisão mostra a cobertura e que nada vai ao LLM.
        !confirm || (cheap && !deferred && !shortQuota && !reviewing)
          ? 'auto-confirmed'
          : preconfirmed && !shortQuota
            ? 'confirmed'
            : 'needs-confirmation'
    },
    coverage,
    prompt: summarizePrompt(input),
    sample
  }
  delete ctx.artifacts.reestimate
  delete ctx.artifacts.preconfirmed
}
