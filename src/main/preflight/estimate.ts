import type { PreflightEstimate, Range } from '../../shared/ipc-contract'
import { REASONING_SLACK_TOKENS } from '../llm/chunk-translator'
import {
  buildContext,
  DEFAULT_CHUNK_LIMITS,
  DEFAULT_CONTEXT_WINDOW,
  SortedTimeline,
  type ChunkLimits
} from '../llm/chunker'
import type { ModelInfo } from '../llm/model-catalog'
import {
  buildSystemPrompt,
  buildTranslateMessage,
  parseGlossary,
  responseSchema
} from '../llm/prompt-builder'
import { planReasoning } from '../llm/reasoning'
import { planLanes } from '../llm/segmenter'
import type { DocumentLookup, MemoryHitResult } from '../memory/job-memory.service'
import type { SubtitleDocument } from '../parsers'
import { countMessageTokens, countTokens, isExactTokenizer, PER_MESSAGE } from './token-counter'

/** Translations are ~20% longer than source (e.g., en -> pt/es), plus per-line JSON overhead. */
const OUTPUT_RATIO = 1.2
const JSON_OVERHEAD_PER_LINE = 8
/** Transport retries and repair passes. */
const RETRY_MARGIN = 1.15
/** Uncertainty band when the local tokenizer differs from the model's. */
const APPROX_LOW = 0.8
const APPROX_HIGH = 1.2

export interface EstimateInput {
  readonly doc: SubtitleDocument<unknown>
  readonly preset: { readonly glossary: readonly unknown[]; readonly prompt: string }
  readonly targetLang: string
  readonly sourceLang?: string
  readonly media?: string
  readonly model: ModelInfo
  /**
   * Result of `lookupDocument(..., { peek: true })`; `context` (partial translation, see
   * `scopeLookup`) feeds the simulated context without counting as translatable lines.
   */
  readonly lookup: DocumentLookup & { readonly context?: ReadonlyMap<number, MemoryHitResult> }
  readonly catalogFetchedAt: number | null
  readonly limits?: Partial<ChunkLimits>
  /** `llm.concurrency.perJob`: matches the runtime lane split. Defaults to 1. */
  readonly maxLanes?: number
}

/**
 * Simulates requests using the exact production pipeline (`planLanes`, `buildContext`,
 * `PromptBuilder`, `responseSchema`) and counts tokens locally (o200k). Unknown translations
 * use the source text as a length proxy in context; each lane only sees the cache and its own
 * outputs, matching parallel execution. Deterministic.
 */
export function estimatePreflight(input: EstimateInput): Omit<PreflightEstimate, 'decision'> {
  const { lookup, model } = input
  const system = buildSystemPrompt({
    targetLang: input.targetLang,
    sourceLang: input.sourceLang,
    glossary: parseGlossary(input.preset.glossary).entries,
    stylePrompt: input.preset.prompt,
    media: input.media
  })
  const cached = new Map<number, string>()
  for (const [cueId, hit] of lookup.hits) cached.set(cueId, hit.translated)
  const fixed = [...(lookup.context?.values() ?? [])]
  for (const f of fixed) cached.set(f.unit.cueId, f.translated)
  const counted = [...lookup.hits.values()].map((h) => h.unit)
  const timeline = new SortedTimeline([...counted, ...fixed.map((f) => f.unit), ...lookup.misses])
  const lanes = planLanes(lookup.misses, {
    maxLanes: input.maxLanes ?? 1,
    limits: { ...DEFAULT_CHUNK_LIMITS, ...input.limits }
  })
  const chunks = lanes.flat()
  // Copies (same context hash as a miss) skip the LLM and reuse the representative's translation.
  const copies = [...lookup.copies.values()].reduce((n, g) => n + g.length, 0)

  // System prompt is identical across chunks: tokenize once outside the loop.
  const systemTokens = countTokens(system) + PER_MESSAGE
  let inputTokens = 0
  let outputTokens = 0
  for (const lane of lanes) {
    const known = new Map(cached)
    for (const chunk of lane) {
      const context = buildContext(timeline, chunk, known, DEFAULT_CONTEXT_WINDOW)
      const user = buildTranslateMessage({
        context,
        targets: chunk.map((u) => ({ cueId: u.cueId, payload: u.unit.payload, speaker: u.speaker }))
      })
      inputTokens += systemTokens + countMessageTokens([{ role: 'user', content: user }])
      if (model.structuredOutputs)
        inputTokens += countTokens(JSON.stringify(responseSchema(chunk.map((u) => u.cueId))))
      const target = chunk.reduce((n, u) => n + countTokens(u.unit.payload), 0)
      outputTokens += Math.ceil(target * OUTPUT_RATIO) + chunk.length * JSON_OVERHEAD_PER_LINE
      for (const u of chunk) known.set(u.cueId, u.unit.payload)
    }
  }

  const approximate = !isExactTokenizer(model.tokenizer)
  const range = (base: number): Range => {
    // Single rounding step over the product of factors.
    return approximate
      ? {
          low: Math.floor(base * APPROX_LOW),
          high: Math.ceil(base * RETRY_MARGIN * APPROX_HIGH)
        }
      : { low: base, high: Math.ceil(base * RETRY_MARGIN) }
  }
  const output = range(outputTokens)
  // Mandatory reasoning: each request may spend the full `max_tokens` slack, billed as output.
  // Applied only to the upper bound (lower bound is visible text), provider-counted (no local
  // tokenizer band) with retry margin.
  if (planReasoning(model).needsSlack)
    output.high += Math.ceil(chunks.length * REASONING_SLACK_TOKENS * RETRY_MARGIN)
  const tokens = { input: range(inputTokens), output }
  const p = model.pricing
  // Requests route to the cheapest provider first (`provider.sort: 'price'`): lower bound uses
  // floor pricing; upper bound uses the max of floor and catalog pricing (fallback target).
  const floor = model.routing?.floorPricing
  const low = p && floor ? floor : p
  const high =
    p && floor
      ? {
          prompt: Math.max(p.prompt, floor.prompt),
          completion: Math.max(p.completion, floor.completion)
        }
      : p
  return {
    model: {
      id: model.id,
      pricing: p,
      catalogFetchedAt:
        input.catalogFetchedAt === null ? null : new Date(input.catalogFetchedAt).toISOString()
    },
    approximate,
    lines: {
      total: counted.length + lookup.misses.length + copies,
      cached: lookup.hits.size,
      toTranslate: lookup.misses.length,
      copies,
      chunks: chunks.length
    },
    tokens,
    cost:
      low && high
        ? {
            low: tokens.input.low * low.prompt + tokens.output.low * low.completion,
            high: tokens.input.high * high.prompt + tokens.output.high * high.completion
          }
        : null
  }
}
