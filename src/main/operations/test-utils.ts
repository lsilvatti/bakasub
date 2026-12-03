import { vi } from 'vitest'
import type { InvokeChannel } from '../../shared/ipc-contract'
import type { AnyOperation, OperationContext } from './operation'
import type { FilePicker } from './ports'
import { OperationRegistry } from './registry'

/** A file picker that records each call and cancels, unless the test says otherwise. */
export function fakeFilePicker(): { [K in keyof FilePicker]: ReturnType<typeof vi.fn> } {
  return {
    openFiles: vi.fn().mockResolvedValue([]),
    openDirectory: vi.fn().mockResolvedValue(null),
    saveFile: vi.fn().mockResolvedValue(null)
  }
}

/** Runs the handler of `channel` directly, as a transport would after parsing the payload. */
export function invoker(
  operations: readonly AnyOperation[],
  ctx: OperationContext = { files: fakeFilePicker() as unknown as FilePicker }
): {
  invoke(channel: InvokeChannel, payload?: unknown): Promise<unknown>
  input(channel: InvokeChannel): { safeParse(v: unknown): { success: boolean; data?: unknown } }
} {
  const registry = new OperationRegistry(operations)
  const op = (channel: InvokeChannel): AnyOperation => {
    const found = registry.get(channel)
    if (!found) throw new Error(`no operation ${channel}`)
    return found as AnyOperation
  }
  return {
    invoke: async (channel, payload = {}) =>
      (op(channel).handle as (p: unknown, c: OperationContext) => unknown)(payload, ctx),
    input: (channel) => {
      const schema = op(channel).input
      if (!schema) throw new Error(`${channel} has no input schema`)
      return schema
    }
  }
}
