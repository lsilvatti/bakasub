/// <reference types="vite/client" />
import type { BakaSubApi } from '@shared/ipc-contract'

declare global {
  interface Window {
    /** Sole API surface exposed by the preload script via contextBridge. */
    readonly api: BakaSubApi
  }
}
