import { BrowserWindow, dialog, shell, type OpenDialogOptions } from 'electron'
import type { ExternalOpener, FilePicker } from '../operations/ports'

/** Native dialogs, modal to `parent` when the caller has a window. */
export function electronFilePicker(parent: BrowserWindow | null): FilePicker {
  const open = (options: OpenDialogOptions): Promise<Electron.OpenDialogReturnValue> =>
    parent ? dialog.showOpenDialog(parent, options) : dialog.showOpenDialog(options)
  return {
    async openFiles({ filters, multiple }) {
      const res = await open({
        properties: ['openFile', ...(multiple ? (['multiSelections'] as const) : [])],
        filters
      })
      return res.canceled ? [] : res.filePaths
    },
    async openDirectory(options = {}) {
      const res = await open({
        properties: ['openDirectory', ...(options.create ? (['createDirectory'] as const) : [])]
      })
      return (!res.canceled && res.filePaths[0]) || null
    },
    async saveFile(options) {
      const res = parent
        ? await dialog.showSaveDialog(parent, options)
        : await dialog.showSaveDialog(options)
      return (!res.canceled && res.filePath) || null
    }
  }
}

export const electronOpener: ExternalOpener = {
  openUrl: (url) => shell.openExternal(url),
  // `openPath` resolves with an error string ('' = success).
  openPath: async (path) => (await shell.openPath(path)) === '',
  showItemInFolder: (path) => shell.showItemInFolder(path)
}
