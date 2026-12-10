import type { AppErrorCode } from '../shared/error-codes'

export type { AppErrorCode }

/** Domain error with a stable code, serialized across IPC as `{ code, message }`. */
export class AppError extends Error {
  constructor(
    readonly code: AppErrorCode,
    message: string,
    options?: { cause?: unknown }
  ) {
    super(message, options)
    this.name = 'AppError'
  }
}
