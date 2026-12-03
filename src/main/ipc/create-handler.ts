import { BrowserWindow, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { is } from '@electron-toolkit/utils'
import type { IpcResult } from '../../shared/ipc-contract'
import { logger } from '../logging/logger'
import { runOperation, type AnyOperation, type OperationContext } from '../operations'
import { electronFilePicker } from '../platform/electron-ports'

export function isTrustedSender(event: IpcMainInvokeEvent): boolean {
  const url = event.senderFrame?.url ?? ''
  if (is.dev && process.env['ELECTRON_RENDERER_URL']) {
    return url.startsWith(process.env['ELECTRON_RENDERER_URL'])
  }
  return url.startsWith('file://')
}

/** Context of one IPC call: dialogs open over the window that asked. */
function contextFor(event: IpcMainInvokeEvent): OperationContext {
  return { files: electronFilePicker(BrowserWindow.fromWebContents(event.sender)) }
}

/**
 * IPC adapter of one operation: rejects untrusted senders, then hands the raw payload to
 * `runOperation` (Zod parse + `{ ok, data } | { ok: false, error }` envelope).
 */
export function createHandler(op: AnyOperation): void {
  ipcMain.handle(op.channel, async (event, raw): Promise<IpcResult<unknown>> => {
    if (!isTrustedSender(event)) {
      logger.ipc.warn(`rejected untrusted sender on ${op.channel}: ${event.senderFrame?.url}`)
      return { ok: false, error: { code: 'FORBIDDEN', message: 'Untrusted sender' } }
    }
    return runOperation(op, raw, contextFor(event), logger.ipc)
  })
}
