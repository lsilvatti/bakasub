import type {
  FreeQuotaStatus,
  JobMemoryMode,
  PreflightEstimate,
  PreflightSampleLine
} from '../../shared/ipc-contract'
import { AppError } from '../errors'
import type { CatalogSnapshot, ModelInfo } from '../llm/model-catalog'
import { parseGlossary } from '../llm/prompt-builder'
import { laneOf } from '../llm/rate-limiter'
import { JobMemoryService } from '../memory/job-memory.service'
import { scopeLookup, type LookupScope } from '../memory/scope-lookup'
import {
  analyzeCoverage,
  type CoverageReport,
  type InlineLexer,
  type SubtitleDocument
} from '../parsers'
import { estimatePreflight } from './estimate'
import { countTokens } from './token-counter'
import { pickSample } from './sample'

export interface PreflightInput {
  readonly doc: SubtitleDocument<unknown>
  readonly format: { readonly lexInline: InlineLexer }
  readonly preset: {
    readonly model: string
    readonly glossary: readonly unknown[]
    readonly temperature: number
    readonly prompt: string
  }
  readonly targetLang: string
  readonly sourceLang?: string
  readonly media?: string
  /** Obra na chave do Job Memory (`mediaScope`); ausente = `''`. Igual no preflight e no job. */
  readonly mediaScope?: string
  /** `skip`: estimativa sem desconto de hits (o job vai ignorar o cache). Padrão `use`. */
  readonly memory?: JobMemoryMode
  /** Tradução parcial (nova tentativa de algumas falas): a estimativa conta só elas. */
  readonly scope?: LookupScope
}

/** Reparos e rodadas extras: requisições além de uma por chunk. */
const REQUEST_MARGIN = 1.25

export interface PreflightOutput {
  readonly estimate: Omit<PreflightEstimate, 'decision'>
  readonly coverage: CoverageReport
  /** 3 a 4 falas entre as que vão à IA; vazio quando nada vai. */
  readonly sample?: PreflightSampleLine[]
  /**
   * As falas que vão à IA (representantes sem cache, em ordem): context hash e tokens do texto
   * de origem. O total do lote conta uma vez as que se repetem entre arquivos (`batch-preflight.ts`).
   */
  readonly misses: readonly { readonly hash: string; readonly tokens: number }[]
}

/** Liga catálogo (preço e capacidades), Job Memory em `peek` e o estimador. Sem rede de LLM. */
export class Preflighter {
  constructor(
    private readonly deps: {
      models: {
        find(id: string, signal?: AbortSignal): Promise<ModelInfo | null>
        get(options?: { signal?: AbortSignal }): Promise<CatalogSnapshot>
      }
      memory: JobMemoryService
      /** Cota diária de modelos free. Sem ela, o preflight não fala de cota. */
      freeQuota?: { status(signal?: AbortSignal): Promise<FreeQuotaStatus> }
      /** `llm.concurrency.perJob` (o corte em lanes muda os chunks). Padrão 1. */
      lanes?: () => Promise<number>
    }
  ) {}

  async run(input: PreflightInput, signal?: AbortSignal): Promise<PreflightOutput> {
    const model = await this.deps.models.find(input.preset.model, signal)
    if (!model)
      throw new AppError(
        'LLM_UNKNOWN_MODEL',
        `Model not found on OpenRouter: ${input.preset.model}`
      )
    const snapshot = await this.deps.models.get({ signal })
    const glossary = parseGlossary(input.preset.glossary).entries
    // Mesma chave do `translateDocument`, para a taxa de acerto bater com a execução real.
    const ctx = JobMemoryService.context({
      targetLang: input.targetLang,
      model: model.id,
      glossary,
      stylePrompt: input.preset.prompt,
      mediaScope: input.mediaScope,
      lexInline: input.format.lexInline,
      sourceLang: input.sourceLang
    })
    const memory = input.memory ?? 'use'
    const full = await this.deps.memory.lookupDocument(input.doc, ctx, {
      peek: true,
      skip: memory === 'skip'
    })
    const lookup = input.scope ? scopeLookup(full, input.scope, input.format.lexInline) : full
    const estimate = estimatePreflight({
      doc: input.doc,
      preset: { glossary, prompt: input.preset.prompt },
      targetLang: input.targetLang,
      sourceLang: input.sourceLang,
      media: input.media,
      model,
      lookup,
      catalogFetchedAt: snapshot.fetchedAt,
      maxLanes: (await this.deps.lanes?.()) ?? 1
    })
    const quota =
      laneOf(model) === 'free' && this.deps.freeQuota
        ? await this.deps.freeQuota.status(signal)
        : null
    const requests = Math.ceil(estimate.lines.chunks * REQUEST_MARGIN)
    const coverage = analyzeCoverage(input.doc)
    // A estimativa leva a conta inteira das falas: lote e resultado não têm a cobertura. Numa
    // tradução parcial, as falas da conta são só as do escopo.
    const { skipped, untranslated } = input.scope
      ? { skipped: 0, untranslated: 0 }
      : coverage.totals
    const withMemory = {
      ...estimate,
      lines: { ...estimate.lines, skipped, untranslated },
      memory
    }
    return {
      estimate: quota
        ? {
            ...withMemory,
            freeQuota: {
              ...quota,
              requests,
              enough: quota.remaining === null ? null : quota.remaining >= requests
            }
          }
        : withMemory,
      coverage,
      // As falas enviadas à IA: os representantes sem cache (já restritos ao escopo, se houver).
      sample: pickSample(
        input.doc,
        lookup.misses.map((m) => m.cueId)
      ),
      misses: lookup.misses.map((m) => ({ hash: m.hash, tokens: countTokens(m.unit.payload) }))
    }
  }
}
