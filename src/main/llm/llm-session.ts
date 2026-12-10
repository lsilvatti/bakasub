import type { AppErrorCode } from '../errors'
import type { ModelInfo } from './model-catalog'
import { planReasoning, type ReasoningRequest } from './reasoning'
import {
  LlmError,
  type ChatMessage,
  type ChatResult,
  type GenerationCost
} from './openrouter-client'
import { initialOutputMode, OutputModeState, requestFormat, type OutputMode } from './output-mode'
import type { Lease, RateLane, RateLimiter, WaitInfo } from './rate-limiter'
import { decide, DEFAULT_RETRY_CONFIG, type RetryConfig } from './retry-policy'

export interface LlmTransport {
  chat(req: import('./openrouter-client').ChatRequest, signal?: AbortSignal): Promise<ChatResult>
  generationCost(id: string, signal?: AbortSignal): Promise<GenerationCost | null>
}

export interface LlmLog {
  info(msg: string): void
  warn(msg: string): void
  debug(msg: string): void
}

const noop = (): void => undefined
export const silentLog: LlmLog = { info: noop, warn: noop, debug: noop }

export type Sleep = (ms: number, signal?: AbortSignal) => Promise<void>

export interface UsageTotals {
  /** Completed responses (failed attempts are excluded). */
  requests: number
  promptTokens: number
  completionTokens: number
  cachedTokens: number
  /** OpenRouter credits (1 = 1 USD), including interrupted generations fetched via `/generation`. */
  cost: number
  /** True if at least one interrupted generation failed its cost lookup. */
  costIncomplete: boolean
}

/** Internal signal for caller cancellation; `translateDocument` maps it to `TranslationCancelled`. */
export class CancelRequested extends Error {
  constructor() {
    super('cancelled')
  }
}

/**
 * Internal signal when another lane fails and the job is draining. Interrupts waits and new
 * requests only; in-flight streams are never aborted because they are already being billed.
 */
export class DrainRequested extends Error {
  constructor() {
    super('draining')
  }
}

/** Classified fatal transport error. */
export class FatalLlmError extends Error {
  constructor(
    readonly code: AppErrorCode,
    message: string
  ) {
    super(message)
  }
}

export type SessionResponse =
  | {
      type: 'ok'
      content: string
      finishReason: string | null
      /** Billed output tokens (including reasoning), or `null` if `usage` was omitted. */
      completionTokens: number | null
      /** Portion of `completionTokens` spent on reasoning, or `null` if unreported. */
      reasoningTokens: number | null
      model: string
      mode: OutputMode
      /** Character count of streamed `delta.reasoning` (0 if none). */
      reasoningChars: number
      /** Upstream provider reported in the stream, or `null` if absent. */
      provider: string | null
      /** Prompt tokens served from provider cache, or `null` if `usage` was omitted. */
      cachedTokens: number | null
    }
  | { type: 'moderated' }

/** Delay before querying `/generation`, as records may not be immediately available. */
const COST_LOOKUP_DELAY_MS = 1500
const COST_LOOKUP_TIMEOUT_MS = 5000

export const OPENROUTER_PRIVACY_URL = 'https://openrouter.ai/settings/privacy'

export function noEndpointMessage(model: string, detail: string): string {
  return (
    `No OpenRouter endpoint accepted requests for ${model} in any output mode ` +
    `(json_schema, json_object, prompt only): ${detail.replace(/\.+$/, '')}. Besides the model itself, your ` +
    `OpenRouter account's provider restrictions (Settings → Privacy: allowed/ignored providers, ` +
    `ZDR) may be excluding every endpoint: ${OPENROUTER_PRIVACY_URL}`
  )
}

/**
 * Manages a job's LLM transport session: applies retries, downgrades structured output modes,
 * and tracks usage. Interrupted generations (abort, timeout, stream error) trigger background
 * cost lookups awaited by `settle()`.
 */
export class LlmSession {
  readonly usage: UsageTotals = {
    requests: 0,
    promptTokens: 0,
    completionTokens: 0,
    cachedTokens: 0,
    cost: 0,
    costIncomplete: false
  }
  private readonly costLookups: Promise<void>[] = []

  private readonly now: () => number
  private readonly outputMode: OutputModeState
  /** `reasoning` payload sent on every request (see `planReasoning`), omitted if undefined. */
  private readonly reasoning: ReasoningRequest | undefined
  /** Tracks whether the first HTTP error body on this lane has already been logged. */
  private errorBodyLogged = false

  constructor(
    private readonly deps: {
      llm: LlmTransport
      sleep: Sleep
      random: () => number
      log: LlmLog
      /** Global rate limiter shared across jobs. */
      limiter: RateLimiter
      /** Read per request so Settings changes take effect for running jobs. */
      retryConfig?: () => Promise<RetryConfig>
      now?: () => number
      /** Notifies the UI when a wait starts (`WaitInfo`) or ends (`null`). */
      onWait?: (w: WaitInfo | null) => void
    },
    private readonly params: {
      model: ModelInfo
      lane: RateLane
      temperature: number
      signal?: AbortSignal
      /** OpenRouter `session_id` for sticky provider routing and prefix cache hits. */
      sessionId?: string
      /** Drain signal (see `DrainRequested`): cancels waits and new requests, not in-flight streams. */
      drain?: AbortSignal
      /** Shared output mode state across lanes; defaults to a session-local instance. */
      outputMode?: OutputModeState
    }
  ) {
    this.now = deps.now ?? Date.now
    this.outputMode = params.outputMode ?? new OutputModeState(initialOutputMode(params.model))
    this.reasoning = planReasoning(params.model).request
  }

  async request(
    messages: readonly ChatMessage[],
    ids: readonly number[],
    maxTokens: number
  ): Promise<SessionResponse> {
    const { signal, lane, drain } = this.params
    // Waits (lease, cooldown, backoff) stop on cancel or drain; in-flight `chat` stops only on cancel.
    const waitSignal = drain && signal ? AbortSignal.any([signal, drain]) : (drain ?? signal)
    const interrupted = (): Error =>
      signal?.aborted || !drain?.aborted ? new CancelRequested() : new DrainRequested()
    let waited = false
    const onWait = (w: WaitInfo): void => {
      waited = true
      this.deps.onWait?.(w)
    }
    for (let attempt = 1; ; attempt++) {
      if (signal?.aborted) throw new CancelRequested()
      if (drain?.aborted) throw new DrainRequested()
      const config = (await this.deps.retryConfig?.()) ?? DEFAULT_RETRY_CONFIG
      let lease: Lease
      try {
        lease = await this.deps.limiter.acquire(lane, { signal: waitSignal, onWait })
      } catch {
        throw interrupted()
      }
      if (waited) {
        waited = false
        this.deps.onWait?.(null)
      }
      const mode = this.outputMode.current
      try {
        const res = await this.deps.llm.chat(
          {
            model: this.params.model.id,
            messages,
            temperature: this.params.temperature,
            maxTokens,
            ...requestFormat(mode, ids),
            routing: {
              sort: 'price',
              ...(this.params.model.routing?.quantizations
                ? { quantizations: this.params.model.routing.quantizations }
                : {})
            },
            ...(this.params.sessionId ? { sessionId: this.params.sessionId } : {}),
            ...(this.reasoning ? { reasoning: this.reasoning } : {})
          },
          signal
        )
        lease.release('ok')
        this.add(res)
        this.deps.log.info(
          `chat ok model=${this.params.model.id} ids=${ids.length} finish=${res.finishReason} ` +
            `max=${maxTokens} tokens=${res.usage?.promptTokens ?? '?'}/${res.usage?.completionTokens ?? '?'} ` +
            `reasoning=${res.usage?.reasoningTokens ?? '?'} cached=${res.usage?.cachedTokens ?? '?'} ` +
            `provider=${res.provider ?? '?'} cost=${res.usage?.cost ?? '?'}`
        )
        return {
          type: 'ok',
          content: res.content,
          finishReason: res.finishReason,
          completionTokens: res.usage?.completionTokens ?? null,
          reasoningTokens: res.usage?.reasoningTokens ?? null,
          model: this.params.model.id,
          mode,
          reasoningChars: res.reasoningChars ?? 0,
          provider: res.provider ?? null,
          cachedTokens: res.usage?.cachedTokens ?? null
        }
      } catch (err) {
        // Release lease before any backoff wait so other lanes are not blocked.
        lease.release(
          err instanceof LlmError && (err.kind === 'rate-limit' || err.kind === 'budget-busy')
            ? 'throttled'
            : 'other'
        )
        if (!(err instanceof LlmError)) throw err
        if (!this.errorBodyLogged && err.details.body !== undefined) {
          // Log once per lane since error bodies are usually identical across retries.
          this.errorBodyLogged = true
          this.deps.log.warn(
            `chat failed body model=${this.params.model.id} mode=${mode} ` +
              `status=${err.status ?? '-'}: ${err.details.body}`
          )
        }
        if (err.generationId && ['aborted', 'timeout', 'stream-error'].includes(err.kind))
          this.lookupCost(err.generationId)
        if (err.kind === 'unsupported-params') {
          // Deterministic: downgrade output mode across the job without backoff or spending an attempt.
          const next = this.outputMode.downgrade(mode)
          if (!next) {
            this.deps.log.warn(
              `chat failed kind=${err.kind} status=${err.status ?? '-'} mode=${mode} -> fatal: ${err.message}`
            )
            throw new FatalLlmError(
              'LLM_NO_ENDPOINT',
              noEndpointMessage(this.params.model.id, err.message)
            )
          }
          if (next.changed)
            this.deps.log.warn(
              `output mode downgraded model=${this.params.model.id} ${mode} -> ${next.mode} ` +
                `(status=${err.status ?? '-'}: ${err.message})`
            )
          attempt--
          continue
        }
        const d = decide(err, attempt, { config, random: this.deps.random, now: this.now() })
        this.deps.log.warn(
          `chat failed kind=${err.kind} status=${err.status ?? '-'} attempt=${attempt} -> ${d.action}: ${err.message}`
        )
        switch (d.action) {
          case 'cancel':
            throw new CancelRequested()
          case 'fatal': {
            const reset = err.details.rateLimit?.resetAtMs
            throw new FatalLlmError(
              d.code,
              d.code === 'LLM_DAILY_LIMIT' && reset
                ? `${err.message} (resets at ${new Date(reset).toISOString()})`
                : err.message
            )
          }
          case 'moderated':
            return { type: 'moderated' }
          case 'retry':
            if (d.scope === 'lane') {
              // 429: cool down the whole lane so subsequent acquires across jobs wait.
              this.deps.limiter.cooldown(lane, this.now() + d.delayMs)
              break
            }
            onWait({ reason: 'backoff', untilMs: this.now() + d.delayMs })
            try {
              await this.deps.sleep(d.delayMs, waitSignal)
            } catch {
              throw interrupted()
            }
            if (signal?.aborted) throw new CancelRequested()
        }
      }
    }
  }

  /** Awaits pending background cost lookups (each has its own timeout). */
  async settle(): Promise<void> {
    await Promise.allSettled(this.costLookups)
  }

  private add(res: ChatResult): void {
    this.usage.requests++
    if (!res.usage) return
    this.usage.promptTokens += res.usage.promptTokens
    this.usage.completionTokens += res.usage.completionTokens
    this.usage.cachedTokens += res.usage.cachedTokens
    this.usage.cost += res.usage.cost
  }

  private lookupCost(id: string): void {
    this.costLookups.push(
      (async () => {
        await this.deps.sleep(COST_LOOKUP_DELAY_MS).catch(() => undefined)
        const c = await this.deps.llm.generationCost(
          id,
          AbortSignal.timeout(COST_LOOKUP_TIMEOUT_MS)
        )
        if (c) {
          this.usage.cost += c.cost
          this.usage.promptTokens += c.promptTokens
          this.usage.completionTokens += c.completionTokens
        } else this.usage.costIncomplete = true
      })().catch(() => {
        this.usage.costIncomplete = true
      })
    )
  }
}

/** Abortable timer-based `Sleep` implementation. */
export const realSleep: Sleep = (ms, signal) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const t = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    const onAbort = (): void => {
      clearTimeout(t)
      reject(signal?.reason)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
