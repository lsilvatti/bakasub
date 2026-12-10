import { randomUUID } from 'node:crypto'
import type {
  JobMemoryMode,
  JobWarning,
  TimelineRange,
  TranslationTimeline
} from '../../shared/ipc-contract'
import { AppError } from '../errors'
import type { HashedUnit } from '../memory/context-hash'
import { JobMemoryService } from '../memory/job-memory.service'
import { scopeLookup, type LookupScope } from '../memory/scope-lookup'
import {
  applyTranslation,
  validateTranslation,
  type Cue,
  type InlineLexer,
  type Item,
  type SubtitleDocument
} from '../parsers'
import { DEFAULT_CHUNK_LIMITS, SortedTimeline, type ChunkLimits } from './chunker'
import { ChunkTranslator, REASONING_SLACK_TOKENS, type LineFailure } from './chunk-translator'
import {
  CancelRequested,
  DrainRequested,
  FatalLlmError,
  LlmSession,
  realSleep,
  silentLog,
  type LlmLog,
  type LlmTransport,
  type Sleep,
  type UsageTotals
} from './llm-session'
import { initialOutputMode, OutputModeState } from './output-mode'
import type { ModelInfo } from './model-catalog'
import { buildSystemPrompt, parseGlossary } from './prompt-builder'
import { planReasoning } from './reasoning'
import { laneOf, RateLimiter, type WaitInfo } from './rate-limiter'
import { DEFAULT_RETRY_CONFIG, type RetryConfig } from './retry-policy'
import { planLanes } from './segmenter'

/**
 * Above this fraction of distinct lines (by context hash) exhausting validation retries, the job
 * fails. Moderation failures are excluded; copies of a line (e.g. frame-by-frame signs) count once.
 */
export const MAX_FAILED_RATIO = 0.1
/** Base delay before extra chunk round N (60 s, 120 s, …). */
export const CHUNK_ROUND_DELAY_MS = 60_000

export interface RetrySettings extends RetryConfig {
  /** Extra chunk rounds after transport retries are exhausted. */
  readonly chunkRounds: number
}

export const DEFAULT_RETRY_SETTINGS: RetrySettings = { ...DEFAULT_RETRY_CONFIG, chunkRounds: 2 }

export interface TranslateInput<F> {
  readonly doc: SubtitleDocument<F>
  readonly format: { readonly lexInline: InlineLexer }
  readonly preset: {
    readonly model: string
    readonly glossary: readonly unknown[]
    readonly temperature: number
    /** Media-type style guidance (included in System Prompt and cache key). */
    readonly prompt: string
  }
  readonly targetLang: string
  readonly sourceLang?: string
  /** Optional media context (synopsis, etc.). */
  readonly media?: string
  /** Media identifier in the Job Memory key (`mediaScope`); defaults to `''`. Must match preflight. */
  readonly mediaScope?: string
  /** `skip`: bypasses Job Memory reads; all lines go to the LLM and overwrite cached entries. */
  readonly memory?: JobMemoryMode
  /**
   * Partial translation: only these lines hit cache/LLM; fixed lines act as context and are
   * excluded from counts and persistence (see `scopeLookup`).
   */
  readonly scope?: LookupScope
  readonly limits?: Partial<ChunkLimits>
}

export interface TranslateDeps {
  readonly llm: LlmTransport
  readonly memory: JobMemoryService
  readonly models: { find(id: string, signal?: AbortSignal): Promise<ModelInfo | null> }
  readonly log?: LlmLog
  readonly sleep?: Sleep
  readonly random?: () => number
  readonly now?: () => number
  /** Process-wide rate limiter. When omitted, only local 429 cooldowns apply (no RPM cap). */
  readonly limiter?: RateLimiter
  /** Read on every request/round (Settings → Advanced). */
  readonly retrySettings?: () => Promise<RetrySettings>
  /** Max lanes for this file (`llm.concurrency.perJob`). Defaults to 1 (sequential). */
  readonly lanes?: () => Promise<number>
  /** `session_id` for sticky routing. Defaults to a per-translation UUID. */
  readonly sessionId?: () => string
}

export interface TranslateProgress {
  readonly phase: 'lookup' | 'translating'
  /** Resolved lines (cached, translated, or failed); reaches `total` on completion. */
  readonly done: number
  /** Total translatable lines in the document. */
  readonly total: number
  readonly cached: number
  readonly chunk?: { readonly completed: number; readonly count: number; readonly inFlight: number }
  readonly timeline?: TranslationTimeline
  readonly cost: number
  /** Set only when all active lanes are waiting (rate limit, cooldown, or backoff). */
  readonly waiting?: WaitInfo
}

export interface TranslateOptions {
  readonly signal?: AbortSignal
  readonly onProgress?: (p: TranslateProgress) => void
  /**
   * Queue slots this translation may use (e.g. first file in a batch cache group while others
   * wait; see `jobs/warmup.ts`). Above 1, scales up to `lanes × laneShare`, capped at `MAX_LANES`.
   */
  readonly laneShare?: number
}

/** Hard cap on lanes per file, even with `laneShare` (matches `llm.concurrency.perJob` max). */
export const MAX_LANES = 8

export interface TranslateResult<F> {
  /** Cues updated via `applyTranslation`; all other items remain intact. */
  readonly doc: SubtitleDocument<F>
  readonly failed: readonly LineFailure[]
  readonly usage: UsageTotals
  readonly cache: { readonly hits: number; readonly misses: number; readonly skipped?: boolean }
  /** Lines resolved by reusing the translation of another line with the same context hash. */
  readonly copies: number
  readonly status: 'completed' | 'completed-with-warnings'
  /**
   * Informational notices (do not change `status`), e.g. output mode downgrade after a 404
   * "No endpoints found". Callers decide how to surface them.
   */
  readonly notices?: readonly JobWarning[]
}

/** Caller-initiated cancellation. Already-translated chunks remain in Job Memory; `usage` holds incurred cost. */
export class TranslationCancelled extends AppError {
  constructor(readonly usage: UsageTotals) {
    super('CANCELLED', 'Translation cancelled')
  }
}

/**
 * Translates a document: looks up Job Memory, sends only misses to the LLM across parallel lanes
 * (`planLanes`, each sequential internally), persists per chunk, and reassembles the document.
 * Serialization is left to the caller.
 *
 * A fatal error in any lane drains the job: no new requests are sent, in-flight requests finish,
 * and valid responses are saved. Caller cancellation aborts everything immediately.
 */
export async function translateDocument<F>(
  input: TranslateInput<F>,
  deps: TranslateDeps,
  options: TranslateOptions = {}
): Promise<TranslateResult<F>> {
  const { signal, onProgress } = options
  const log = deps.log ?? silentLog

  const model = await deps.models.find(input.preset.model, signal)
  if (!model)
    throw new AppError('LLM_UNKNOWN_MODEL', `Model not found on OpenRouter: ${input.preset.model}`)

  const glossary = parseGlossary(input.preset.glossary)
  if (glossary.invalid) log.warn(`glossary: ${glossary.invalid} invalid entries ignored`)

  const ctx = JobMemoryService.context({
    targetLang: input.targetLang,
    model: model.id,
    glossary: glossary.entries,
    stylePrompt: input.preset.prompt,
    mediaScope: input.mediaScope,
    lexInline: input.format.lexInline,
    sourceLang: input.sourceLang
  })

  const skipMemory = input.memory === 'skip'
  if (skipMemory) log.info('job memory: saved translations ignored for this job')
  const full = await deps.memory.lookupDocument(input.doc, ctx, { skip: skipMemory })
  const lookup = input.scope
    ? scopeLookup(full, input.scope, input.format.lexInline)
    : { ...full, context: new Map<number, never>() }
  const known = new Map<number, string>()
  for (const [cueId, hit] of lookup.hits) known.set(cueId, hit.translated)
  for (const [cueId, fixed] of lookup.context) known.set(cueId, fixed.translated)
  // LLM context: cache hits + fixed translations + representatives (copies would repeat the same line).
  // Sorted once since `buildContext` runs on every chunk and repair.
  const timeline = new SortedTimeline([
    ...[...lookup.hits.values()].map((h) => h.unit),
    ...[...lookup.context.values()].map((c) => c.unit),
    ...lookup.misses
  ])
  const copyUnits = [...lookup.copies.values()].flat()
  // Job lines: fixed context lines are excluded from counts and output.
  const allUnits = [...[...lookup.hits.values()].map((h) => h.unit), ...lookup.misses, ...copyUnits]
  const total = allUnits.length
  const distinct = new Set(allUnits.map((u) => u.hash)).size
  const maxFailed = Math.floor(distinct * MAX_FAILED_RATIO)

  const sleep = deps.sleep ?? realSleep
  const now = deps.now ?? Date.now
  const settings = deps.retrySettings ?? (async () => DEFAULT_RETRY_SETTINGS)
  const limiter =
    deps.limiter ??
    new RateLimiter({ config: async () => ({ freeRpm: Infinity, paidRpm: null }), sleep, now })

  const perJob = Math.max(1, (await deps.lanes?.()) ?? 1)
  const share = Math.max(1, Math.floor(options.laneShare ?? 1))
  const boosted = share > 1
  const lanes = planLanes(lookup.misses, {
    maxLanes: boosted ? Math.max(perJob, Math.min(MAX_LANES, perJob * share)) : perJob,
    // Other files in the batch group are waiting on this one, so latency outweighs translated
    // `before` context at lane heads. Cuts remain free (same chunk count and cost).
    ...(boosted ? { minChunksPerLane: 1 } : {}),
    limits: { ...DEFAULT_CHUNK_LIMITS, ...input.limits }
  })
  const chunkCount = lanes.reduce((n, l) => n + l.length, 0)
  if (lanes.length > 1)
    log.info(`translating in ${lanes.length} lanes: ${lanes.map((l) => l.length).join('+')} chunks`)

  const timeIndexOf = new Map(allUnits.map((u) => [u.cueId, u.timeIndex]))
  const cachedRanges = toRanges([...lookup.hits.values()].map((h) => h.unit.timeIndex))
  const laneRanges: TimelineRange[] = lanes.map((l) => {
    const lastChunk = l[l.length - 1]
    return [l[0][0].timeIndex, lastChunk[lastChunk.length - 1].timeIndex + 1]
  })
  const translatedIdx = new Set<number>()
  const failedIdx = new Set<number>()
  // In-flight chunk per lane.
  const active = new Map<number, readonly HashedUnit[]>()
  // Current wait state per lane.
  const waits = new Map<number, WaitInfo>()
  const running = new Set<number>()

  const failed: LineFailure[] = []
  const failedIds = new Set<number>()
  // Representative lines that exhausted validation retries (counted once per copy group).
  let validationFailed = 0
  const markFailed = (f: LineFailure): void => {
    failed.push(f)
    failedIds.add(f.cueId)
    const idx = timeIndexOf.get(f.cueId)
    if (idx !== undefined) failedIdx.add(idx)
    done++
  }
  let done = lookup.hits.size
  let completed = 0
  let phase: TranslateProgress['phase'] = 'lookup'

  const sessions: LlmSession[] = []
  const usage = (): UsageTotals => sumUsage(sessions.map((s) => s.usage))

  // Report "waiting" only when every active lane is waiting, showing whichever resumes earliest.
  const waiting = (): WaitInfo | undefined => {
    let first: WaitInfo | undefined
    for (const lane of running) {
      const w = waits.get(lane)
      if (!w) return undefined
      if (!first || w.untilMs < first.untilMs) first = w
    }
    return first
  }
  const emit = (): void => {
    if (!onProgress) return
    const w = waiting()
    onProgress({
      phase,
      done,
      total,
      cached: lookup.hits.size,
      ...(chunkCount > 0 ? { chunk: { completed, count: chunkCount, inFlight: active.size } } : {}),
      timeline: {
        total,
        cached: cachedRanges,
        translated: toRanges(translatedIdx),
        failed: toRanges(failedIdx),
        active: toRanges([...active.values()].flatMap((c) => c.map((u) => u.timeIndex))),
        lanes: laneRanges
      },
      cost: usage().cost,
      ...(w ? { waiting: w } : {})
    })
  }

  emit()
  phase = 'translating'

  const sessionId = deps.sessionId?.() ?? randomUUID()
  const system = buildSystemPrompt({
    targetLang: input.targetLang,
    sourceLang: input.sourceLang,
    glossary: glossary.entries,
    stylePrompt: input.preset.prompt,
    media: input.media
  })
  // Shared across the job so a downgrade in one lane applies to all lanes.
  const outputMode = new OutputModeState(initialOutputMode(model))
  const drain = new AbortController()
  let fatal: unknown = null
  const stop = (err: unknown): void => {
    if (fatal === null) fatal = err
    drain.abort()
  }
  // Inter-round waits abort on either caller cancellation or job drain.
  const waitSignal = signal ? AbortSignal.any([signal, drain.signal]) : drain.signal

  const runLane = async (laneIdx: number): Promise<void> => {
    const session = new LlmSession(
      {
        llm: deps.llm,
        sleep,
        random: deps.random ?? Math.random,
        log,
        limiter,
        retryConfig: settings,
        now,
        onWait: (w) => {
          if (w) waits.set(laneIdx, w)
          else waits.delete(laneIdx)
          emit()
        }
      },
      {
        model,
        lane: laneOf(model),
        temperature: input.preset.temperature,
        signal,
        sessionId,
        drain: drain.signal,
        outputMode
      }
    )
    sessions.push(session)
    const translator = new ChunkTranslator(
      session,
      {
        system,
        timeline,
        known,
        lexInline: input.format.lexInline,
        sourceLang: input.sourceLang,
        targetLang: input.targetLang,
        maxCompletionTokens: model.maxCompletionTokens,
        reasoningSlack: planReasoning(model).needsSlack ? REASONING_SLACK_TOKENS : 0,
        log
      },
      {
        accept: async (entries) => {
          // No `signal`: the response is already paid for and validated; abort only blocks new
          // requests (checked in the next `session.request`). The transaction is short and atomic.
          // Only representatives are stored: copies share the same context hash and cache row.
          const r = await deps.memory.commitChunk(
            ctx,
            entries.map((e) => ({ hashed: e.unit, translated: e.translated }))
          )
          done += entries.length
          for (const e of entries) {
            translatedIdx.add(e.unit.timeIndex)
            for (const copy of lookup.copies.get(e.unit.cueId) ?? []) {
              // Same normalized payload implies the same marker structure; validate against the
              // copy's own skeleton as a safeguard.
              const issues = validateTranslation(copy.unit, e.translated, input.format.lexInline)
              if (issues.length > 0) {
                markFailed({ cueId: copy.cueId, reason: 'UNTRANSLATED_VALIDATION_FAILED', issues })
                continue
              }
              known.set(copy.cueId, e.translated)
              translatedIdx.add(copy.timeIndex)
              done++
            }
          }
          if (r.rejected.length) log.warn(`memory rejected ids: ${r.rejected.join(',')}`)
          emit()
        },
        fail: (f) => {
          markFailed(f)
          for (const copy of lookup.copies.get(f.cueId) ?? [])
            markFailed({ ...f, cueId: copy.cueId })
          if (f.reason === 'UNTRANSLATED_VALIDATION_FAILED') validationFailed++
        }
      }
    )

    const chunks = lanes[laneIdx]
    for (const [i, chunk] of chunks.entries()) {
      if (fatal !== null || signal?.aborted) return
      active.set(laneIdx, chunk)
      emit()
      try {
        for (let round = 0; ; round++) {
          // On extra rounds, only retry lines unresolved by earlier rounds (accepted ones are already in Job Memory).
          const rest = chunk.filter((u) => !known.has(u.cueId) && !failedIds.has(u.cueId))
          if (rest.length === 0) break
          try {
            await translator.run(rest)
            break
          } catch (err) {
            const rounds = (await settings()).chunkRounds
            if (
              !(err instanceof FatalLlmError && err.code === 'LLM_UNAVAILABLE') ||
              round >= rounds
            )
              throw err
            const delay = CHUNK_ROUND_DELAY_MS * (round + 1)
            log.warn(
              `lane ${laneIdx + 1}/${lanes.length} chunk ${i + 1}/${chunks.length}: retries ` +
                `exhausted (${err.message}); extra round ${round + 1}/${rounds} in ${delay / 1000}s`
            )
            waits.set(laneIdx, { reason: 'backoff', untilMs: now() + delay })
            emit()
            try {
              await sleep(delay, waitSignal)
            } catch {
              throw signal?.aborted ? new CancelRequested() : new DrainRequested()
            }
            waits.delete(laneIdx)
          }
        }
      } catch (err) {
        // Drain: another lane already recorded the fatal error; just exit.
        if (!(err instanceof DrainRequested)) stop(err)
        return
      } finally {
        active.delete(laneIdx)
        waits.delete(laneIdx)
      }
      completed++
      if (validationFailed > maxFailed)
        stop(
          new AppError(
            'LLM_TOO_MANY_FAILURES',
            `${validationFailed} of ${distinct} distinct lines failed validation`
          )
        )
      emit()
    }
  }

  for (let i = 0; i < lanes.length; i++) running.add(i)
  await Promise.all(
    lanes.map(async (_, laneIdx) => {
      try {
        await runLane(laneIdx)
      } catch (err) {
        stop(err)
      } finally {
        running.delete(laneIdx)
      }
    })
  )
  await Promise.all(sessions.map((s) => s.settle()))

  if (fatal !== null || signal?.aborted) {
    const err = fatal ?? new CancelRequested()
    if (
      signal?.aborted ||
      err instanceof CancelRequested ||
      (err instanceof AppError && err.code === 'CANCELLED')
    )
      throw new TranslationCancelled(usage())
    if (err instanceof FatalLlmError) throw new AppError(err.code, err.message)
    throw err
  }
  emit()

  const units = new Map(allUnits.map((u) => [u.cueId, u]))
  const items = input.doc.items.map((item): Item<F> => {
    if (item.kind !== 'cue') return item
    const translated = known.get(item.id)
    const unit = units.get(item.id)
    if (translated === undefined || !unit) return item
    const r = applyTranslation(item as Cue<F>, unit.unit, translated, input.format.lexInline)
    return r.ok ? r.cue : item
  })

  return {
    doc: { ...input.doc, items },
    failed,
    usage: usage(),
    cache: {
      hits: lookup.hits.size,
      misses: lookup.misses.length + copyUnits.length,
      ...(skipMemory ? { skipped: true } : {})
    },
    copies: copyUnits.length,
    status: failed.length > 0 ? 'completed-with-warnings' : 'completed',
    notices: outputMode.downgrades.map((d) => ({
      code: 'output-mode',
      model: model.id,
      from: d.from,
      to: d.to
    }))
  }
}

function sumUsage(all: readonly UsageTotals[]): UsageTotals {
  const u: UsageTotals = {
    requests: 0,
    promptTokens: 0,
    completionTokens: 0,
    cachedTokens: 0,
    cost: 0,
    costIncomplete: false
  }
  for (const x of all) {
    u.requests += x.requests
    u.promptTokens += x.promptTokens
    u.completionTokens += x.completionTokens
    u.cachedTokens += x.cachedTokens
    u.cost += x.cost
    u.costIncomplete ||= x.costIncomplete
  }
  return u
}

/** Converts positions into sorted, merged `[from, to)` ranges. */
export function toRanges(indices: Iterable<number>): TimelineRange[] {
  const sorted = [...new Set(indices)].sort((a, b) => a - b)
  const out: [number, number][] = []
  for (const i of sorted) {
    const last = out[out.length - 1]
    if (last && last[1] === i) last[1] = i + 1
    else out.push([i, i + 1])
  }
  return out
}
