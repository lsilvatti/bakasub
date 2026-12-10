import type { AppErrorCode } from '../errors'
import type { LlmError } from './openrouter-client'

/** Configurable in Settings -> Advanced (`llm.retry.*`). */
export interface RetryConfig {
  /** Max attempts for 429/502/503. */
  readonly maxThrottled: number
  /** Max attempts for 5xx, timeout, stream error, and network failures. */
  readonly maxTransient: number
  readonly baseDelayMs: number
  readonly maxDelayMs: number
}

export const DEFAULT_RETRY_CONFIG: RetryConfig = {
  maxThrottled: 5,
  maxTransient: 3,
  baseDelayMs: 1000,
  maxDelayMs: 30_000
}

/** Caps overly long server-sent `Retry-After` / `X-RateLimit-Reset` hints. */
export const RETRY_AFTER_CAP_MS = 60_000

export type RetryDecision =
  /**
   * `lane`: 429 or 402 in-flight budget; pauses the entire lane (all jobs wait).
   * `request`: only this request waits.
   */
  | { action: 'retry'; delayMs: number; scope: 'lane' | 'request' }
  | { action: 'fatal'; code: AppErrorCode }
  | { action: 'moderated' }
  | { action: 'cancel' }

/** Exponential backoff (base, 2x, 4x…) with [50%, 100%] jitter capped at `maxDelayMs`. */
export function backoffDelay(
  attempt: number,
  config: Pick<RetryConfig, 'baseDelayMs' | 'maxDelayMs'> = DEFAULT_RETRY_CONFIG,
  random: () => number = Math.random
): number {
  const base = Math.min(config.maxDelayMs, config.baseDelayMs * 2 ** (attempt - 1))
  return Math.round(base * (0.5 + random() / 2))
}

/** Server-requested wait (`Retry-After`, else `X-RateLimit-Reset`), capped. */
function serverHint(err: LlmError, now: number): number | undefined {
  const reset = err.details.rateLimit?.resetAtMs
  const hint = err.retryAfterMs ?? (reset !== undefined ? Math.max(0, reset - now) : undefined)
  return hint === undefined ? undefined : Math.min(hint, RETRY_AFTER_CAP_MS)
}

/**
 * Decides how to handle a transport error on `attempt` (1-based) of a request.
 * Content errors (JSON/markers) do not go through here—they are handled by `ChunkTranslator`.
 */
export function decide(
  err: LlmError,
  attempt: number,
  o: { config?: RetryConfig; random?: () => number; now?: number } = {}
): RetryDecision {
  const config = o.config ?? DEFAULT_RETRY_CONFIG
  const random = o.random ?? Math.random
  const now = o.now ?? Date.now()
  switch (err.kind) {
    case 'auth':
      return { action: 'fatal', code: 'LLM_AUTH' }
    case 'credits':
      return { action: 'fatal', code: 'LLM_CREDITS' }
    case 'bad-request':
      return { action: 'fatal', code: 'LLM_BAD_REQUEST' }
    case 'daily-limit':
      return { action: 'fatal', code: 'LLM_DAILY_LIMIT' }
    // Deterministic: retrying unchanged never succeeds. `LlmSession` downgrades the output mode
    // before reaching here; this case only fires when no lower tier exists.
    case 'unsupported-params':
      return { action: 'fatal', code: 'LLM_NO_ENDPOINT' }
    case 'moderation':
      return { action: 'moderated' }
    case 'aborted':
      return { action: 'cancel' }
    case 'rate-limit':
    case 'budget-busy':
    case 'unavailable':
      if (attempt >= config.maxThrottled) return { action: 'fatal', code: 'LLM_UNAVAILABLE' }
      return {
        action: 'retry',
        delayMs: serverHint(err, now) ?? backoffDelay(attempt, config, random),
        // 503 is usually model/provider-specific, not account-wide: don't stall the lane.
        // 402 in-flight budget is account-wide, like 429.
        scope: err.kind === 'unavailable' ? 'request' : 'lane'
      }
    case 'server':
    case 'timeout':
    case 'stream-error':
    case 'network':
      if (attempt >= config.maxTransient) return { action: 'fatal', code: 'LLM_UNAVAILABLE' }
      return { action: 'retry', delayMs: backoffDelay(attempt, config, random), scope: 'request' }
  }
}
