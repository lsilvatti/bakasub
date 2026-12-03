import type { TFunction } from 'i18next'
import type { PreflightEstimate } from '@shared/ipc-contract'
import { formatUsd } from '@renderer/lib/format'

/**
 * What the cost review has to say: `zero` = nothing goes to the AI; `free` = a model that
 * charges nothing; `dynamic` = the price is only known after the request.
 */
export type CostKind = 'zero' | 'free' | 'range' | 'dynamic'

export function costKind(e: PreflightEstimate): CostKind {
  if (e.lines.toTranslate === 0) return 'zero'
  if (e.model.pricing?.prompt === 0 && e.model.pricing.completion === 0) return 'free'
  return e.cost ? 'range' : 'dynamic'
}

export const costRange = (
  cost: NonNullable<PreflightEstimate['cost']>,
  t: TFunction,
  lang: string
): string =>
  t('preflight.costRange', { low: formatUsd(cost.low, lang), high: formatUsd(cost.high, lang) })

/**
 * The funnel in one line, from the part that costs money: to the AI, cached, repeats and, in a
 * batch total, the lines another file of the batch already sends (`batchRepeats`).
 */
export function aiFunnelLine(
  {
    toTranslate,
    cached,
    copies,
    batchRepeats = 0
  }: PreflightEstimate['lines'] & { batchRepeats?: number },
  t: TFunction
): string {
  return [
    t('preflight.toAi', { count: toTranslate }),
    ...(cached ? [t('lineCount.inline.cached', { count: cached })] : []),
    ...(copies ? [t('lineCount.inline.copies', { count: copies })] : []),
    ...(batchRepeats ? [t('lineCount.inline.batchRepeats', { count: batchRepeats })] : [])
  ].join(' · ')
}
