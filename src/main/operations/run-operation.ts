import type { IpcResult } from '../../shared/ipc-contract'
import { AppError } from '../errors'
import { redactor } from '../logging/secrets'
import type { AnyOperation, OperationContext } from './operation'

export interface OperationLog {
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
}

export interface RunOperationOptions {
  /**
   * Replace the message of an `INTERNAL` error with `INTERNAL_ERROR_MESSAGE`. The HTTP transport
   * sets it: a browser on the network gets no stack-adjacent detail; the full error is in the log.
   */
  maskInternal?: boolean
  /** Masks secrets in every message sent back. Defaults to the app-wide `redactor`. */
  redact?: (s: string) => string
}

/** What a masked `INTERNAL` error says: the detail stays in the log, behind authentication. */
export const INTERNAL_ERROR_MESSAGE = 'Internal error. Details are in the Logs screen.'

/**
 * Validates the raw payload, runs the operation and maps the outcome to the result envelope
 * every transport returns: `AppError` keeps its stable code, anything else is `INTERNAL`.
 * Messages leave the process redacted: an unexpected error may quote a URL, header or cookie.
 */
export async function runOperation(
  op: AnyOperation,
  raw: unknown,
  ctx: OperationContext,
  log: OperationLog,
  opts: RunOperationOptions = {}
): Promise<IpcResult<unknown>> {
  const redact = opts.redact ?? ((s: string) => redactor.text(s))
  try {
    let payload = raw
    if (op.input) {
      const parsed = op.input.safeParse(raw)
      if (!parsed.success) {
        return {
          ok: false,
          error: { code: 'INVALID_INPUT', message: redact(parsed.error.message) }
        }
      }
      payload = parsed.data
    }
    await ctx.checkPaths?.(op.channel, payload)
    // `AnyOperation` is a union: the payload was validated against this same operation's schema.
    const handle = op.handle as (p: unknown, c: OperationContext) => unknown
    return { ok: true, data: await handle(payload, ctx) }
  } catch (err) {
    if (err instanceof AppError) {
      const message = redact(err.message)
      log.warn(`${op.channel} -> ${err.code}: ${message}`)
      return { ok: false, error: { code: err.code, message } }
    }
    log.error(`handler failed: ${op.channel}`, err)
    const message = opts.maskInternal
      ? INTERNAL_ERROR_MESSAGE
      : redact(err instanceof Error ? err.message : 'Unknown error')
    return { ok: false, error: { code: 'INTERNAL', message } }
  }
}
