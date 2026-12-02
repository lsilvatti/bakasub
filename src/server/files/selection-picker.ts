import { stat } from 'node:fs/promises'
import { AppError } from '../../main/errors'
import type { FilePicker } from '../../main/operations'
import { SELECTION_FIELD } from '../../shared/web-api'
import type { VolumeRoots } from './volume-roots'

/** What the web adapter sent as the volume browser's result, if anything. */
export function selectionOf(body: unknown): unknown {
  return body && typeof body === 'object'
    ? (body as Record<string, unknown>)[SELECTION_FIELD]
    : undefined
}

const MAX_SELECTION = 1_000

/**
 * `FilePicker` of one HTTP request: the "dialog" already happened in the browser, so the
 * picker returns what the person chose there, once every path is confirmed inside the roots.
 * No selection = cancelled. Saving files (preset and log export) has no web equivalent yet.
 */
export function selectionPicker(roots: VolumeRoots, selection: unknown): FilePicker {
  return {
    async openFiles({ multiple }) {
      if (!Array.isArray(selection)) return []
      const picked = selection
        .filter((p): p is string => typeof p === 'string' && p.length <= 4096)
        .slice(0, multiple ? MAX_SELECTION : 1)
      const out: string[] = []
      // A path outside the roots is dropped like any invalid pick (the operation drops those too).
      for (const p of picked) {
        const real = await roots.resolve(p).catch(() => null)
        if (real) out.push(real)
      }
      return out
    },
    async openDirectory() {
      if (typeof selection !== 'string' || selection.length > 4096) return null
      const real = await roots.resolve(selection)
      if (!(await stat(real)).isDirectory()) throw new AppError('INVALID_PATH', 'not-a-directory')
      return real
    },
    saveFile: () =>
      Promise.reject(
        new AppError('NOT_AVAILABLE_ON_SERVER', 'Save dialog is not available on the server')
      )
  }
}
