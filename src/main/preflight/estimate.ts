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

/** Tradução ~20% maior que a origem (pt/es a partir de en) + overhead do JSON por linha. */
const OUTPUT_RATIO = 1.2
const JSON_OVERHEAD_PER_LINE = 8
/** Reparos e retries de transporte. */
const RETRY_MARGIN = 1.15
/** Tokenizer local diferente do do modelo. */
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
   * Resultado de `lookupDocument(..., { peek: true })`; `context` (tradução parcial, ver
   * `scopeLookup`) entra no contexto simulado sem contar como linha.
   */
  readonly lookup: DocumentLookup & { readonly context?: ReadonlyMap<number, MemoryHitResult> }
  readonly catalogFetchedAt: number | null
  readonly limits?: Partial<ChunkLimits>
  /** `llm.concurrency.perJob`: o mesmo corte em lanes da execução. Padrão 1. */
  readonly maxLanes?: number
}

/**
 * Simula o envio com o MESMO código de produção (`planLanes`, `buildContext`, `PromptBuilder`,
 * `responseSchema`) e conta tokens localmente (o200k). Traduções ainda desconhecidas entram no
 * contexto como o próprio texto de origem (tamanho parecido). Cada lane é simulada só com o
 * cache e as próprias traduções, como na execução paralela. Determinístico.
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
  // Cópias (mesmo context hash de um miss) não vão ao LLM: reaplicam a tradução do representante.
  const copies = [...lookup.copies.values()].reduce((n, g) => n + g.length, 0)

  // O System Prompt é o mesmo em todo chunk: tokenizado uma vez, fora do laço.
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
    // Um único arredondamento sobre o produto dos fatores.
    return approximate
      ? {
          low: Math.floor(base * APPROX_LOW),
          high: Math.ceil(base * RETRY_MARGIN * APPROX_HIGH)
        }
      : { low: base, high: Math.ceil(base * RETRY_MARGIN) }
  }
  const output = range(outputTokens)
  // Raciocínio obrigatório: cada requisição pode gastar a folga inteira de `max_tokens`, cobrada
  // como saída. Só no teto (o piso é o texto visível); contado pelo provedor, sem a faixa do
  // tokenizer local, mas com os retries.
  if (planReasoning(model).needsSlack)
    output.high += Math.ceil(chunks.length * REASONING_SLACK_TOKENS * RETRY_MARGIN)
  const tokens = { input: range(inputTokens), output }
  const p = model.pricing
  // Pedidos vão primeiro ao provedor mais barato (`provider.sort: 'price'`): o piso é o preço
  // dele; o teto, o maior entre ele e o de vitrine (para onde o fallback pode ir).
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
