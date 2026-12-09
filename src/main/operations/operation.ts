import type { ZodType } from 'zod'
import type { InvokeChannel, IpcInvokeContract } from '../../shared/ipc-contract'
import type { FilePicker } from './ports'

export type OperationRequest<C extends InvokeChannel> = IpcInvokeContract[C]['req']
export type OperationResponse<C extends InvokeChannel> = IpcInvokeContract[C]['res']

/**
 * What a transport hands an operation besides the payload. Everything here is scoped to the
 * caller: the file picker of the IPC adapter opens its dialogs over the window that asked.
 */
export interface OperationContext {
  readonly files: FilePicker
  /** Optional transport-level path policy check (no-op on desktop; `VolumeRoots` on the server). */
  readonly checkPaths?: (channel: InvokeChannel, payload: unknown) => Promise<void>
  /**
   * Resolves a path to its real location or throws when it leaves the allowed folders (no-op on
   * desktop; `VolumeRoots.resolve` on the server). For paths an operation derives itself, such as
   * the files it lists next to a video, which `checkPaths` never saw.
   */
  readonly confinePath?: (path: string) => Promise<string>
}

/**
 * One request/response operation of the app, free of any transport. The IPC adapter
 * (`ipc/create-handler.ts`) and, later, the HTTP one only check the caller and wrap the result.
 */
export interface Operation<C extends InvokeChannel> {
  readonly channel: C
  /** Zod schema of the payload; required when `req` is not `void`. */
  readonly input?: ZodType<OperationRequest<C>>
  handle(
    payload: OperationRequest<C>,
    ctx: OperationContext
  ): Promise<OperationResponse<C>> | OperationResponse<C>
}

/** Union of every concrete operation: keeps `channel`, `input` and `handle` correlated. */
export type AnyOperation = { [C in InvokeChannel]: Operation<C> }[InvokeChannel]

export function defineOperation<C extends InvokeChannel>(
  channel: C,
  spec: Omit<Operation<C>, 'channel'>
): Operation<C> {
  return { channel, ...spec }
}
