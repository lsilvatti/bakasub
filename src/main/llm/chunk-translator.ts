import type { HashedUnit } from '../memory/context-hash'
import { validateTranslation, type InlineLexer, type Issue } from '../parsers'
import { inspectChunk, type GuardIssue, type GuardLine } from './chunk-guard'
import { buildContext, DEFAULT_CONTEXT_WINDOW, type SortedTimeline } from './chunker'
import { FatalLlmError, type LlmLog, type LlmSession, type SessionResponse } from './llm-session'
import { buildRepairMessage, buildTranslateMessage } from './prompt-builder'
import { reasoningStarved } from './reasoning'
import { parseTranslations } from './response-parser'
import { estimateTokens } from './token-estimate'

/** 1 initial translation + 2 repair attempts. */
export const MAX_CONTENT_ATTEMPTS = 3
/** Max binary splits to isolate content-filtered lines. */
const MAX_MODERATION_SPLITS = 3
/**
 * Max binary splits on `finish_reason: length` (truncated visible output). Once reached,
 * further truncations consume content attempts instead of splitting down to single lines (O(N) requests).
 */
export const MAX_LENGTH_SPLITS = 3
const RESPONSE_LOG_LIMIT = 2048
/** Extra `max_tokens` headroom for models whose reasoning cannot be disabled. */
export const REASONING_SLACK_TOKENS = 1024
/**
 * Max `max_tokens` multiplier when reasoning exhausts the output budget (1x -> 2x -> 4x):
 * at most 2 retries before throwing `LLM_REASONING_BUDGET`.
 */
export const MAX_BUDGET_FACTOR = 4

export type LineFailureReason = 'UNTRANSLATED_VALIDATION_FAILED' | 'UNTRANSLATED_CONTENT_FILTERED'

export interface LineFailure {
  readonly cueId: number
  readonly reason: LineFailureReason
  readonly issues: readonly Issue[]
}

export interface ChunkSink {
  /** Validated translations from a round (persisted to Job Memory by the caller). */
  accept(entries: readonly { unit: HashedUnit; translated: string }[]): Promise<void>
  fail(failure: LineFailure): void
}

interface Attempt {
  count: number
  returned: string | null
  issues: (Issue | GuardIssue)[]
}

type Entry = { unit: HashedUnit; translated: string }

interface SplitDepth {
  moderation: number
  length: number
}

/**
 * Runs the per-chunk translation loop: translate -> validate markers and content guard ->
 * accept valid lines -> repair invalid lines (up to `MAX_CONTENT_ATTEMPTS`; guard-only issues
 * are accepted with a warning on the final attempt). Handles reasoning-starved `length` by
 * growing `max_tokens`, visible truncation by splitting, and moderation by binary splitting.
 * Sequential so each round benefits from newly accepted translations as context.
 */
export class ChunkTranslator {
  /**
   * `max_tokens` multiplier (grows 2x up to `MAX_BUDGET_FACTOR` on reasoning starvation).
   * Persists across subsequent chunks on the same lane since `max_tokens` is a cap, not a floor.
   */
  private budgetFactor = 1

  constructor(
    private readonly session: LlmSession,
    private readonly env: {
      system: string
      timeline: SortedTimeline
      known: Map<number, string>
      lexInline: InlineLexer
      maxCompletionTokens: number | null
      /** Job languages; content guard checks echo and length ratio only when both are known and differ. */
      sourceLang?: string
      targetLang: string
      /** Extra tokens added to `max_tokens` when model reasoning cannot be disabled. */
      reasoningSlack?: number
      log: LlmLog
    },
    private readonly sink: ChunkSink
  ) {}

  run(lines: readonly HashedUnit[]): Promise<void> {
    return this.runLines(lines, { moderation: 0, length: 0 }, new Map())
  }

  /**
   * `attempts` is shared across splits so a line never gets extra retries by being split into a half.
   */
  private async runLines(
    lines: readonly HashedUnit[],
    depth: SplitDepth,
    attempts: Map<number, Attempt>
  ): Promise<void> {
    for (const u of lines)
      if (!attempts.has(u.cueId)) attempts.set(u.cueId, { count: 0, returned: null, issues: [] })
    let pending = [...lines]
    // Lines already accepted in this call; included in duplicate detection for subsequent rounds.
    const acceptedHere: GuardLine[] = []
    const accept = async (entries: Entry[]): Promise<void> => {
      await this.acceptAll(entries)
      for (const e of entries) acceptedHere.push(guardLine(e))
    }

    while (pending.length > 0) {
      const repair = pending.some((u) => attempts.get(u.cueId)!.count > 0)
      const maxTokens = this.maxTokens(pending)
      const res = await this.session.request(
        [
          { role: 'system', content: this.env.system },
          { role: 'user', content: this.message(pending, attempts, repair) }
        ],
        pending.map((u) => u.cueId),
        maxTokens
      )

      if (res.type === 'moderated') {
        if (pending.length > 1 && depth.moderation < MAX_MODERATION_SPLITS) {
          const next = { ...depth, moderation: depth.moderation + 1 }
          for (const half of halves(pending)) await this.runLines(half, next, attempts)
        } else
          for (const u of pending)
            this.sink.fail({ cueId: u.cueId, reason: 'UNTRANSLATED_CONTENT_FILTERED', issues: [] })
        return
      }

      if (res.finishReason === 'length' && reasoningStarved(res, estimateTokens)) {
        // Splitting does not help (each half re-reasons and repeats system + context);
        // retry the same chunk with a larger budget without consuming content attempts.
        if (this.grow(pending, maxTokens)) {
          this.env.log.warn(
            `reasoning used the output budget (reasoning=${res.reasoningTokens ?? '?'}/` +
              `${res.completionTokens ?? '?'} tokens, max_tokens=${maxTokens}); ` +
              `retrying ${pending.length} lines with budget x${this.budgetFactor}`
          )
          continue
        }
        throw new FatalLlmError(
          'LLM_REASONING_BUDGET',
          `The model spent its output budget on reasoning (reasoning=${res.reasoningTokens ?? '?'}/` +
            `${res.completionTokens ?? '?'} tokens at max_tokens=${maxTokens})`
        )
      }

      const parsed = parseTranslations(
        res.content,
        pending.map((u) => u.cueId)
      )

      if (res.finishReason === 'length' && pending.length > 1 && depth.length < MAX_LENGTH_SPLITS) {
        // Truncated output: accept valid lines before the cutoff without spending attempts,
        // then split only the remainder. At the split cap, fall through to normal handling below.
        const valid: Entry[] = []
        if (parsed.ok)
          for (const u of pending) {
            const value = parsed.values.get(u.cueId)
            if (
              value !== undefined &&
              validateTranslation(u.unit, value, this.env.lexInline).length === 0
            )
              valid.push({ unit: u, translated: value })
          }
        // No attempts spent here: lines held by the content guard are split along with the rest.
        const held = this.guard(valid, acceptedHere)
        const kept = valid.filter((e) => !held.has(e.unit.cueId))
        if (held.size)
          this.env.log.warn(`content guard held truncated lines: [${formatHeld(held)}]`)
        this.env.log.warn(
          `truncated response: kept ${kept.length}/${pending.length} lines, splitting the rest ` +
            describe(res)
        )
        this.logContent(res)
        await accept(kept)
        const keptIds = new Set(kept.map((e) => e.unit.cueId))
        const rest = pending.filter((u) => !keptIds.has(u.cueId))
        if (rest.length > 1) {
          const next = { ...depth, length: depth.length + 1 }
          for (const half of halves(rest)) await this.runLines(half, next, attempts)
          return
        }
        // Single line left: nothing to split; continue in this call keeping attempts and guard context.
        pending = rest
        continue
      }

      const accepted: Entry[] = []
      if (!parsed.ok) {
        this.env.log.warn(`unparseable response (${parsed.problem}) ${describe(res)}`)
        this.logContent(res)
        for (const u of pending) {
          const a = attempts.get(u.cueId)!
          a.count++
          // Nothing usable returned: next round falls back to the translate prompt instead of repair.
          a.returned = null
          a.issues = []
        }
      } else {
        if (parsed.extra.length) this.env.log.debug(`ignored extra ids: ${parsed.extra.join(',')}`)
        const problems: string[] = []
        const valid: Entry[] = []
        for (const u of pending) {
          const a = attempts.get(u.cueId)!
          a.count++
          const value = parsed.values.get(u.cueId)
          if (value === undefined) {
            a.returned = ''
            a.issues = []
            problems.push(`${u.cueId}:MISSING`)
            continue
          }
          const issues = validateTranslation(u.unit, value, this.env.lexInline)
          if (issues.length === 0) valid.push({ unit: u, translated: value })
          else {
            a.returned = value
            a.issues = issues
            problems.push(`${u.cueId}:${issues.map(formatIssue).join('+')}`)
          }
        }
        const held = this.guard(valid, acceptedHere)
        const waived: string[] = []
        for (const e of valid) {
          const soft = held.get(e.unit.cueId)
          if (!soft) {
            accepted.push(e)
            continue
          }
          const a = attempts.get(e.unit.cueId)!
          const codes = `${e.unit.cueId}:${soft.map(formatIssue).join('+')}`
          if (a.count >= MAX_CONTENT_ATTEMPTS) {
            // May be legitimate (original quote, identical lines); accept with warning rather than fail.
            accepted.push(e)
            waived.push(codes)
            continue
          }
          a.returned = e.translated
          a.issues = soft
          problems.push(codes)
        }
        if (waived.length)
          this.env.log.warn(
            `content guard: accepted on the last attempt despite [${waived.join(' ')}] ${describe(res)}`
          )
        if (parsed.truncated)
          this.env.log.warn(
            `truncated response: recovered ${parsed.values.size}/${pending.length} lines ${describe(res)}`
          )
        if (accepted.length < pending.length) {
          this.env.log.warn(
            `invalid lines in response: ${pending.length - accepted.length}/${pending.length} ` +
              `[${problems.join(' ')}]` +
              (parsed.extra.length ? ` extra=${parsed.extra.length}` : '') +
              ` ${describe(res)}`
          )
          this.logContent(res)
        }
      }

      await accept(accepted)

      const done = new Set(accepted.map((e) => e.unit.cueId))
      const next: HashedUnit[] = []
      for (const u of pending) {
        if (done.has(u.cueId)) continue
        const a = attempts.get(u.cueId)!
        if (a.count >= MAX_CONTENT_ATTEMPTS)
          this.sink.fail({
            cueId: u.cueId,
            reason: 'UNTRANSLATED_VALIDATION_FAILED',
            // Guard-only issues never reach here (they are accepted on the final attempt).
            issues: a.issues.filter(isMarkerIssue)
          })
        else next.push(u)
      }
      pending = next
    }
  }

  private guard(
    round: readonly Entry[],
    accepted: readonly GuardLine[]
  ): Map<number, GuardIssue[]> {
    if (!round.length) return new Map()
    return inspectChunk(round.map(guardLine), accepted, {
      sourceLang: this.env.sourceLang,
      targetLang: this.env.targetLang
    })
  }

  private async acceptAll(entries: Entry[]): Promise<void> {
    if (!entries.length) return
    await this.sink.accept(entries)
    for (const e of entries) this.env.known.set(e.unit.cueId, e.translated)
  }

  /** Logs subtitle content only at debug level. */
  private logContent(res: OkResponse): void {
    this.env.log.debug(`response content: ${res.content.slice(0, RESPONSE_LOG_LIMIT)}`)
  }

  private message(
    pending: readonly HashedUnit[],
    attempts: ReadonlyMap<number, Attempt>,
    repair: boolean
  ): string {
    const context = buildContext(this.env.timeline, pending, this.env.known, DEFAULT_CONTEXT_WINDOW)
    const hasFeedback = pending.some((u) => attempts.get(u.cueId)!.returned !== null)
    if (repair && hasFeedback)
      return buildRepairMessage({
        context,
        failures: pending.map((u) => ({
          unit: u.unit,
          speaker: u.speaker,
          returned: attempts.get(u.cueId)!.returned,
          issues: attempts.get(u.cueId)!.issues
        }))
      })
    return buildTranslateMessage({
      context,
      targets: pending.map((u) => ({ cueId: u.cueId, payload: u.unit.payload, speaker: u.speaker }))
    })
  }

  /**
   * Computes `max_tokens`: ~2.5x target payload + JSON overhead (with a floor) + reasoning slack,
   * scaled by `budgetFactor` and capped by the model limit.
   */
  private maxTokens(pending: readonly HashedUnit[]): number {
    const target = pending.reduce((n, u) => n + estimateTokens(u.unit.payload), 0)
    const base =
      Math.max(256, Math.ceil(target * 2.5) + pending.length * 8) + (this.env.reasoningSlack ?? 0)
    const want = base * this.budgetFactor
    return this.env.maxCompletionTokens ? Math.min(want, this.env.maxCompletionTokens) : want
  }

  /** Doubles `budgetFactor` if doing so increases `maxTokens`; returns `false` when already capped. */
  private grow(pending: readonly HashedUnit[], current: number): boolean {
    while (this.budgetFactor < MAX_BUDGET_FACTOR) {
      this.budgetFactor = Math.min(this.budgetFactor * 2, MAX_BUDGET_FACTOR)
      if (this.maxTokens(pending) > current) return true
    }
    return false
  }
}

type OkResponse = Extract<SessionResponse, { type: 'ok' }>

/** Formats diagnostic metadata for a response without logging subtitle text. */
export function describe(res: OkResponse): string {
  return (
    `model=${res.model} provider=${res.provider ?? '?'} mode=${res.mode} ` +
    `finish=${res.finishReason ?? '-'} out=${res.completionTokens ?? '?'} ` +
    `reasoning_tokens=${res.reasoningTokens ?? '?'} cached=${res.cachedTokens ?? '?'} ` +
    `reasoning_streamed=${res.reasoningChars > 0 ? `${res.reasoningChars}ch` : 'no'} ` +
    `chars=${res.content.length}`
  )
}

function guardLine(e: Entry): GuardLine {
  return { cueId: e.unit.cueId, plain: e.unit.plain, translated: e.translated }
}

const GUARD_CODES: ReadonlySet<string> = new Set<GuardIssue['code']>([
  'DUPLICATE_TRANSLATION',
  'MISALIGNED_ANSWER',
  'UNTRANSLATED_ECHO',
  'LENGTH_RATIO'
])

function isMarkerIssue(i: Issue | GuardIssue): i is Issue {
  return !GUARD_CODES.has(i.code)
}

function formatHeld(held: ReadonlyMap<number, readonly GuardIssue[]>): string {
  return [...held].map(([id, issues]) => `${id}:${issues.map(formatIssue).join('+')}`).join(' ')
}

function formatIssue(i: Issue | GuardIssue): string {
  if (!isMarkerIssue(i)) {
    if (i.code === 'DUPLICATE_TRANSLATION') return `${i.code}(id=${i.id})`
    if (i.code === 'LENGTH_RATIO') return `${i.code}(${i.direction})`
    return i.code
  }
  const extra = [
    i.id !== undefined ? `id=${i.id}` : null,
    i.expected !== undefined ? `expected=${i.expected}` : null,
    i.actual !== undefined ? `actual=${i.actual}` : null
  ].filter(Boolean)
  return extra.length ? `${i.code}(${extra.join(',')})` : i.code
}

function halves<T>(xs: readonly T[]): T[][] {
  const mid = Math.ceil(xs.length / 2)
  return [xs.slice(0, mid), xs.slice(mid)]
}
