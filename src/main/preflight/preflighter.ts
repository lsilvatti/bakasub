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
  /** Media identifier for the Job Memory key (`mediaScope`); defaults to `''`. Must match the job. */
  readonly mediaScope?: string
  /** `skip` excludes cache hits from the estimate (the job will bypass cache). Defaults to `use`. */
  readonly memory?: JobMemoryMode
  /** Partial translation (retrying selected cues): restricts the estimate to those cues. */
  readonly scope?: LookupScope
}

/** Multiplier accounting for extra repair and retry requests beyond one per chunk. */
const REQUEST_MARGIN = 1.25

export interface PreflightOutput {
  readonly estimate: Omit<PreflightEstimate, 'decision'>
  readonly coverage: CoverageReport
  /** Sample cues to be sent to the LLM; empty when nothing is sent. */
  readonly sample?: PreflightSampleLine[]
  /**
   * Uncached representative cues sent to the LLM, in order (context hash and source token count).
   * Batch totals deduplicate hashes across files (`batch-preflight.ts`).
   */
  readonly misses: readonly { readonly hash: string; readonly tokens: number }[]
}

/** Combines the model catalog, read-only Job Memory lookup (`peek`), and cost estimator without calling the LLM. */
export class Preflighter {
  constructor(
    private readonly deps: {
      models: {
        find(id: string, signal?: AbortSignal): Promise<ModelInfo | null>
        get(options?: { signal?: AbortSignal }): Promise<CatalogSnapshot>
      }
      memory: JobMemoryService
      /** Daily quota provider for free models; omitted quota skips free-tier checks. */
      freeQuota?: { status(signal?: AbortSignal): Promise<FreeQuotaStatus> }
      /** `llm.concurrency.perJob` (lane splitting affects chunking). Defaults to 1. */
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
    // Must match `translateDocument`'s context key so cache hit rates align with execution.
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
    // Carry full line counts on the estimate since batch/result views omit coverage.
    // Partial translations count only scoped cues.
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
      sample: pickSample(
        input.doc,
        lookup.misses.map((m) => m.cueId)
      ),
      misses: lookup.misses.map((m) => ({ hash: m.hash, tokens: countTokens(m.unit.payload) }))
    }
  }
}
