/**
 * Ports the operations use for what only the host can do (native dialogs, the OS shell). The
 * desktop implements them with Electron (`platform/electron-ports.ts`); a headless host
 * provides its own or rejects the call.
 */

export interface FileFilter {
  name: string
  /** Without the dot: `['mkv', 'mp4']`. */
  extensions: string[]
}

/** Native file dialogs. Every method resolves to "nothing" when the person cancels. */
export interface FilePicker {
  openFiles(options: { filters: FileFilter[]; multiple?: boolean }): Promise<string[]>
  openDirectory(options?: { create?: boolean }): Promise<string | null>
  saveFile(options: {
    title?: string
    defaultPath: string
    filters: FileFilter[]
  }): Promise<string | null>
}

/** Hands a URL or a path to the operating system. */
export interface ExternalOpener {
  openUrl(url: string): Promise<void>
  /** Opens a folder or file with its default app; `false` when the OS refused. */
  openPath(path: string): Promise<boolean>
  /** Shows the item selected in the file manager. */
  showItemInFolder(path: string): void
}
