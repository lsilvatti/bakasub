import { useCallback } from 'react'
import { usePageState } from '@renderer/lib/page-state'
import type { PresetDraft } from './preset-draft'

/** Draft key of the preset being created (custom presets use their id). */
export const NEW_PRESET = 'new'

type Drafts = Readonly<Record<string, PresetDraft>>
const EMPTY: Drafts = {}

/**
 * Unsaved edits per preset (`NEW_PRESET` for the one being created). Only edited presets have an
 * entry, so "has a draft" means "has unsaved changes". Kept as page state: switching presets or
 * screens keeps them; saving, discarding or deleting removes them.
 */
export function usePresetDrafts(): {
  drafts: Drafts
  /** Replace a draft; `null` forgets it. */
  put: (key: string, next: PresetDraft | null) => void
} {
  const [drafts, setDrafts] = usePageState<Drafts>('presets.drafts', EMPTY)
  const put = useCallback(
    (key: string, next: PresetDraft | null) =>
      setDrafts((all) => {
        if (next) return { ...all, [key]: next }
        if (!(key in all)) return all
        const rest = { ...all }
        delete rest[key]
        return rest
      }),
    [setDrafts]
  )
  return { drafts, put }
}
