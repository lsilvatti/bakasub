import { preflightDecision } from '../../preflight/decision'
import { cacheGroupKey } from '../warmup'
import type { Step } from '../step-context'
import { summarizePrompt } from './prompt-summary'
import { translationInput } from './translation-input'

/**
 * Estimates tokens/cost before any LLM call and decides whether the job needs confirmation.
 * The decision is stored in the artifact; the runner pauses before `translate`.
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
  // Only the batch total uses these keys, and only while awaiting confirmation (`JobManager` clears
  // them on confirm or cancel); `cacheGroupKey` is `null` with `memory: 'skip'` (no discount).
  const batched = 'deferConfirmToBatch' in ctx.spec && ctx.spec.deferConfirmToBatch === true
  const waits = decision === 'needs-confirmation'
  const group = batched && waits && !input.retry ? cacheGroupKey(ctx.spec) : null
  ctx.artifacts.preflight = {
    estimate: {
      ...estimate,
      // Line retry: counts reflect only the retried cues; cleanup belongs to the full-file translation.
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
