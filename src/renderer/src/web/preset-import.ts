import type { IpcResult, PresetImportResult } from '@shared/ipc-contract'
import { MAX_PRESET_FILE_BYTES, PRESETS_IMPORT_PATH } from '@shared/web-api'
import { authSession } from './auth'
import { postJson } from './web-api'

export interface UploadPresetDeps {
  fetch?: typeof fetch
  onUnauthorized?: () => void
}

/**
 * Validates the chosen `.json` file against `MAX_PRESET_FILE_BYTES` and sends its content to
 * `POST /api/presets/import`, where the server validates it with `PresetService.importPresets`.
 */
export async function uploadPresetFile(
  file: Pick<File, 'name' | 'size' | 'text'>,
  onConflict: 'rename' | 'skip',
  deps: UploadPresetDeps = {}
): Promise<IpcResult<PresetImportResult>> {
  if (file.size > MAX_PRESET_FILE_BYTES) {
    return {
      ok: false,
      error: { code: 'INVALID_PRESET_FILE', message: 'too-large' }
    }
  }
  const text = await file.text()
  const fetchFn = deps.fetch ?? window.fetch.bind(window)
  const onUnauthorized = deps.onUnauthorized ?? (() => authSession.markUnauthenticated())
  return postJson<PresetImportResult>(
    fetchFn,
    PRESETS_IMPORT_PATH,
    { text, onConflict, fileName: file.name },
    onUnauthorized
  )
}
