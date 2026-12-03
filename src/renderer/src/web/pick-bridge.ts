import type { OpenDialogKind } from '@shared/ipc-contract'

/** What a `window.api.dialog.*` call asks the volume browser for. */
export type PickRequest =
  | { mode: 'files'; kind: OpenDialogKind; multiple: boolean }
  | { mode: 'folder' }
  | { mode: 'output' }

/** Paths for `files`, one path for the folder modes; `null` = cancelled. */
export type PickResult = string[] | string | null

export interface PendingPick {
  /** Changes with every request: the browser remounts with a clean state. */
  id: number
  request: PickRequest
  resolve(result: PickResult): void
}

type Listener = (pick: PendingPick | null) => void

/**
 * Hands the web adapter's dialog calls (plain promises, outside React) to the volume browser
 * mounted in the app (`VolumeBrowserHost`). One pick at a time: a new request cancels the
 * one still open, like a second native dialog could not open over the first.
 */
export class PickBridge {
  private pending: PendingPick | null = null
  private next = 1
  private readonly listeners = new Set<Listener>()

  request(request: PickRequest): Promise<PickResult> {
    this.pending?.resolve(null)
    return new Promise((resolve) => {
      const pick: PendingPick = {
        id: this.next++,
        request,
        resolve: (result) => {
          if (this.pending !== pick) return
          this.set(null)
          resolve(result)
        }
      }
      this.set(pick)
    })
  }

  current = (): PendingPick | null => this.pending

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener)
    return () => void this.listeners.delete(listener)
  }

  private set(pick: PendingPick | null): void {
    this.pending = pick
    for (const l of this.listeners) l(pick)
  }
}

export const pickBridge = new PickBridge()
