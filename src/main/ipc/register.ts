import type { OperationRegistry } from '../operations'
import { createHandler } from './create-handler'

/** Exposes every operation of the registry as an `ipcMain.handle` channel. */
export function registerIpc(operations: OperationRegistry): void {
  for (const op of operations.list()) createHandler(op)
}
