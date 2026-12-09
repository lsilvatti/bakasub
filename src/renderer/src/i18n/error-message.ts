import { ERROR_CODES, type ErrorCode } from '@shared/error-codes'
import { IpcCallError } from '@renderer/lib/ipc'
import { isWebApp } from '@renderer/lib/runtime'
import { i18n } from '.'

const KNOWN = new Set<string>(ERROR_CODES)
const isKnown = (code: string): code is ErrorCode => KNOWN.has(code)

/** A reason the Main stored as an error code. Anything else is an older, ready-made sentence. */
export function reasonText(reason: string): string {
  return isKnown(reason) ? codeText(reason) : reason
}

/** Docker has no install button: its missing-tool messages point to the image instead. */
function codeText(code: ErrorCode): string {
  if (isWebApp() && (code === 'SIDECAR_MISSING' || code === 'FFMPEG_MISSING'))
    return i18n.t(`errors:${code}_web`)
  return i18n.t(`errors:${code}`)
}

/**
 * User-facing text for any thrown value. Always by code: the Main's `message` is for logs and
 * may carry paths or HTTP details.
 */
export function errorMessage(err: unknown): string {
  if (err instanceof IpcCallError && isKnown(err.code)) return codeText(err.code)
  if (!(err instanceof IpcCallError)) return i18n.t('errors:unexpected')
  return i18n.t('errors:unknown', { code: err.code })
}
