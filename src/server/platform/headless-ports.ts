import { AppError } from '../../main/errors'
import type { ExternalOpener, FilePicker } from '../../main/operations'
import type { ConsentGate } from '../../main/sidecars/types'

const unavailable = (what: string): AppError =>
  new AppError('NOT_AVAILABLE_ON_SERVER', `${what} is not available on the server`)

/**
 * No native dialogs on a server: the web UI picks paths from the mounted volumes and sends
 * them in the payload. An operation that still asks for a dialog fails with a stable code.
 */
export const headlessFilePicker: FilePicker = {
  openFiles: () => Promise.reject(unavailable('File dialog')),
  openDirectory: () => Promise.reject(unavailable('Folder dialog')),
  saveFile: () => Promise.reject(unavailable('Save dialog'))
}

/** No OS shell: links are opened by the browser, folders cannot be shown. */
export const headlessOpener: ExternalOpener = {
  openUrl: () => Promise.reject(unavailable('Opening links')),
  openPath: async () => false,
  showItemInFolder: () => undefined
}

/**
 * The image ships ffmpeg and mkvtoolnix and the server only uses the installed ones, so nothing
 * is ever downloaded: any download request is refused.
 */
export const refuseDownloads: ConsentGate = { confirmDownload: async () => false }
