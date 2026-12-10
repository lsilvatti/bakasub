import type { ModelInfo } from './model-catalog'
import type { ResponseFormat } from './openrouter-client'
import { responseSchema } from './prompt-builder'

/**
 * Output mode tiers, ordered from strictest to most permissive. A 404 "No endpoints found"
 * (`unsupported-params`) steps down one tier; Zod validates the response at every tier.
 *
 * - `json_schema_strict`: strict `json_schema` + `provider.require_parameters` (only endpoints
 *   supporting every parameter).
 * - `json_schema`: same schema without `require_parameters`; OpenRouter treats `response_format`
 *   as a soft preference (unsupported endpoints ignore it).
 * - `json_object`: free-form JSON.
 * - `prompt`: prompt instructions only.
 */
export const OUTPUT_MODES = ['json_schema_strict', 'json_schema', 'json_object', 'prompt'] as const
export type OutputMode = (typeof OUTPUT_MODES)[number]

/** Strictest tier the model catalog reports as supported. */
export function initialOutputMode(
  m: Pick<ModelInfo, 'structuredOutputs' | 'responseFormat'>
): OutputMode {
  if (m.structuredOutputs) return 'json_schema_strict'
  if (m.responseFormat) return 'json_object'
  return 'prompt'
}

export function requestFormat(
  mode: OutputMode,
  ids: readonly number[]
): { responseFormat?: ResponseFormat; requireParameters?: boolean } {
  switch (mode) {
    case 'json_schema_strict':
      return {
        responseFormat: { type: 'json_schema', name: 'translations', schema: responseSchema(ids) },
        requireParameters: true
      }
    case 'json_schema':
      return {
        responseFormat: { type: 'json_schema', name: 'translations', schema: responseSchema(ids) }
      }
    case 'json_object':
      return { responseFormat: { type: 'json_object' } }
    case 'prompt':
      return {}
  }
}

export interface OutputModeDowngrade {
  readonly from: OutputMode
  readonly to: OutputMode
}

/**
 * Per-job output mode shared across all lanes: once downgraded, no chunk (in this or any other
 * lane) retries the previous tier. Strictly monotonic downward.
 */
export class OutputModeState {
  private mode: OutputMode
  private readonly history: OutputModeDowngrade[] = []

  constructor(initial: OutputMode) {
    this.mode = initial
  }

  get current(): OutputMode {
    return this.mode
  }

  get downgrades(): readonly OutputModeDowngrade[] {
    return this.history
  }

  /**
   * Records a 404 for a request made in `failed`. If another lane already downgraded past `failed`,
   * returns the current mode without stepping down again. Returns `null` if no lower tier exists.
   */
  downgrade(failed: OutputMode): { mode: OutputMode; changed: boolean } | null {
    if (OUTPUT_MODES.indexOf(this.mode) > OUTPUT_MODES.indexOf(failed))
      return { mode: this.mode, changed: false }
    const next = OUTPUT_MODES[OUTPUT_MODES.indexOf(this.mode) + 1]
    if (!next) return null
    this.history.push({ from: this.mode, to: next })
    this.mode = next
    return { mode: next, changed: true }
  }
}
