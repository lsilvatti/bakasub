import type { ModelInfo } from './model-catalog'

/** From lowest to highest effort (OpenRouter unified scale). */
export const REASONING_EFFORTS = [
  'none',
  'minimal',
  'low',
  'medium',
  'high',
  'xhigh',
  'max'
] as const
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number]

/** Model reasoning capabilities normalized from `/api/v1/models` `reasoning` object. */
export interface ReasoningSupport {
  /** Cannot be disabled: never send `effort: "none"` or `enabled: false`. */
  readonly mandatory: boolean
  /** Omitted = model does not support effort selection. */
  readonly supportedEfforts?: readonly ReasoningEffort[]
  /** `false` = disabled by default (nothing to send). Omitted = unknown. */
  readonly defaultEnabled?: boolean
  /** Supports `reasoning.max_tokens` (direct budget). */
  readonly supportsMaxTokens: boolean
}

/** Request `reasoning` payload. Uses `effort` or `enabled`, never `exclude` (which still bills). */
export type ReasoningRequest = { readonly effort: ReasoningEffort } | { readonly enabled: false }

export interface ReasoningPlan {
  /** Payload to send; omitted = send nothing (keeps request body unchanged). */
  readonly request?: ReasoningRequest
  /** Reasoning remains enabled, so `max_tokens` needs extra headroom. */
  readonly needsSlack: boolean
}

/**
 * Decides how to minimize reasoning for a model: subtitle translation does not need it, and
 * reasoning tokens count toward `max_tokens` alongside output text.
 * 1. No catalog control -> nothing.
 * 2. `mandatory` -> lowest supported effort (or nothing if unlisted) + slack.
 * 3. `none` supported -> `effort: "none"`.
 * 4. Disableable without `none` (or unlisted) -> `enabled: false`, unless already default-off.
 */
export function planReasoning(model: Pick<ModelInfo, 'reasoning'>): ReasoningPlan {
  const r = model.reasoning
  if (!r) return { needsSlack: false }
  const efforts = r.supportedEfforts ?? []
  if (r.mandatory) {
    const lowest = REASONING_EFFORTS.find((e) => e !== 'none' && efforts.includes(e))
    return lowest ? { request: { effort: lowest }, needsSlack: true } : { needsSlack: true }
  }
  if (efforts.includes('none')) return { request: { effort: 'none' }, needsSlack: false }
  if (r.defaultEnabled === false) return { needsSlack: false }
  return { request: { enabled: false }, needsSlack: false }
}

export function isReasoningEffort(v: string): v is ReasoningEffort {
  return (REASONING_EFFORTS as readonly string[]).includes(v)
}

/** Above this share of output in reasoning tokens, `length` means budget starvation (not an oversized chunk). */
const REASONING_SHARE = 0.5
/** Without `reasoning_tokens`: estimated visible text below this share of billed output indicates hidden tokens. */
const VISIBLE_SHARE = 0.25

/**
 * Checks whether a `finish_reason: length` response spent its budget on reasoning. Primary
 * signal: `usage.completion_tokens_details.reasoning_tokens` relative to `completion_tokens`.
 * Without that field, compares estimated visible text to billed output; without `usage`, only
 * empty content counts.
 */
export function reasoningStarved(
  res: {
    readonly content: string
    readonly completionTokens: number | null
    readonly reasoningTokens: number | null
  },
  estimate: (text: string) => number
): boolean {
  const out = res.completionTokens
  if (out !== null && out > 0) {
    if (res.reasoningTokens !== null) return res.reasoningTokens >= out * REASONING_SHARE
    return estimate(res.content) < out * VISIBLE_SHARE
  }
  return res.content.trim() === ''
}
