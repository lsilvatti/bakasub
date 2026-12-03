import type { IpcResult } from '../../shared/ipc-contract'
import { AppError } from '../errors'
import type { AnyOperation, OperationContext } from './operation'

export interface OperationLog {
  warn(...args: unknown[]): void
  error(...args: unknown[]): void
}

/**
 * Validates the raw payload, runs the operation and maps the outcome to the result envelope
 * every transport returns: `AppError` keeps its stable code, anything else is `INTERNAL`.
 */
export async function runOperation(
  op: AnyOperation,
  raw: unknown,
  ctx: OperationContext,
  log: OperationLog
): Promise<IpcResult<unknown>> {
  try {
    let payload = raw
    if (op.input) {
      const parsed = op.input.safeParse(raw)
      if (!parsed.success) {
        return { ok: false, error: { code: 'INVALID_INPUT', message: parsed.error.message } }
      }
      payload = parsed.data
    }
    await ctx.checkPaths?.(op.channel, payload)
    // `AnyOperation` is a union: the payload was validated against this same operation's schema.
    const handle = op.handle as (p: unknown, c: OperationContext) => unknown
    return { ok: true, data: await handle(payload, ctx) }
  } catch (err) {
    if (err instanceof AppError) {
      log.warn(`${op.channel} -> ${err.code}: ${err.message}`)
      return { ok: false, error: { code: err.code, message: err.message } }
    }
    log.error(`handler failed: ${op.channel}`, err)
    return {
      ok: false,
      error: { code: 'INTERNAL', message: err instanceof Error ? err.message : 'Unknown error' }
    }
  }
}
