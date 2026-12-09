import { isAbsolute, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

/** Where the trusted renderer is served from. */
export interface TrustedRendererOrigin {
  /** Dev server URL (`ELECTRON_RENDERER_URL`); only its origin is trusted. */
  readonly devUrl?: string
  /** Directory of the packaged renderer bundle; only `file://` pages inside it are trusted. */
  readonly rendererDir: string
}

/** The parts of `IpcMainInvokeEvent` the check reads (kept structural: no `electron` import). */
export interface SenderEvent {
  readonly senderFrame: { readonly url: string } | null
  readonly sender: { readonly mainFrame: unknown }
}

function originOf(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/** `file://` URL of a page inside `dir` (not the directory itself, not a sibling `dir-evil`). */
function isFileInside(url: string, dir: string): boolean {
  let path: string
  try {
    if (new URL(url).protocol !== 'file:') return false
    path = fileURLToPath(url)
  } catch {
    return false
  }
  const rel = relative(resolve(dir), resolve(path))
  return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel)
}

export function isTrustedRendererUrl(url: string, origin: TrustedRendererOrigin): boolean {
  if (origin.devUrl) {
    const expected = originOf(origin.devUrl)
    // `file://` and other opaque origins serialize as "null": never a match.
    return expected !== null && expected !== 'null' && originOf(url) === expected
  }
  return isFileInside(url, origin.rendererDir)
}

/**
 * Only the main frame of a window showing the app's own renderer may invoke operations: a
 * subframe (an `<iframe>` of any origin) or a page outside the bundle is refused.
 */
export function isTrustedSender(event: SenderEvent, origin: TrustedRendererOrigin): boolean {
  const frame = event.senderFrame
  if (!frame || frame !== event.sender.mainFrame) return false
  return isTrustedRendererUrl(frame.url, origin)
}
