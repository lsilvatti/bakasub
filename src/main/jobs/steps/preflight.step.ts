import { preflightDecision } from '../../preflight/decision'
import { cacheGroupKey } from '../warmup'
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
  const { estimate, coverage, sample, misses } = await ctx.deps.preflight.run(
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
  const decision = preflightDecision({
    spec: ctx.spec,
    estimate,
    threshold: await ctx.deps.preflight.autoConfirmBelowUsd(),
    retry: !!input.retry,
    reviewing,
    preconfirmed
  })
  if (estimate.freeQuota?.enough === false)
    ctx.warn({
      code: 'free-quota',
      requests: estimate.freeQuota!.requests,
      // `enough: false` is only decided with a known count.
      remaining: estimate.freeQuota!.remaining ?? 0
    })
  // Só o total do lote usa as chaves, e só enquanto o job aguarda confirmação (o `JobManager` as
  // apaga ao confirmar ou cancelar); `cacheGroupKey` é `null` com `memory: 'skip'` (sem desconto).
  const batched = 'deferConfirmToBatch' in ctx.spec && ctx.spec.deferConfirmToBatch === true
  const waits = decision === 'needs-confirmation'
  const group = batched && waits && !input.retry ? cacheGroupKey(ctx.spec) : null
  ctx.artifacts.preflight = {
    estimate: {
      ...estimate,
      // Nova tentativa: a conta é só das falas enviadas; a limpeza é da tradução do arquivo.
      ...(input.cleanup && !input.retry ? { cleanup: input.cleanup } : {}),
      ...(input.retry ? { lineRetry: true as const } : {}),
      decision
    },
    coverage,
    prompt: summarizePrompt(input),
    sample,
    ...(group
      ? {
          repeats: {
            group,
            hashes: misses.map((m) => m.hash.slice(0, 16)),
            tokens: misses.map((m) => m.tokens)
          }
        }
      : {})
  }
  delete ctx.artifacts.reestimate
  delete ctx.artifacts.preconfirmed
}
