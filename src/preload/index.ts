import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import { createApiSurface, type Invoke } from '../shared/api-surface'
import { EVENT_CHANNELS, INVOKE_CHANNELS, type EventChannel } from '../shared/ipc-contract'

const invokeAllowlist: ReadonlySet<string> = new Set(INVOKE_CHANNELS)
const eventAllowlist: ReadonlySet<string> = new Set(EVENT_CHANNELS)

const invoke: Invoke = (channel, ...args) => {
  if (!invokeAllowlist.has(channel)) {
    return Promise.reject(new Error(`IPC channel not allowed: ${channel}`))
  }
  return ipcRenderer.invoke(channel, ...args)
}

// Never expose raw `ipcRenderer` or `event` objects to the renderer.
const api = createApiSurface(invoke, {
  files: { pathFor: (file) => webUtils.getPathForFile(file) },
  events: {
    on(channel: EventChannel, listener) {
      if (!eventAllowlist.has(channel)) throw new Error(`IPC event not allowed: ${channel}`)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const wrapped = (_e: IpcRendererEvent, payload: any): void => listener(payload)
      ipcRenderer.on(channel, wrapped)
      return () => ipcRenderer.removeListener(channel, wrapped)
    }
  }
})

if (!process.contextIsolated) {
  throw new Error('contextIsolation must be enabled')
}
contextBridge.exposeInMainWorld('api', api)
