import type { ModelList } from '@shared/ipc-contract'
import { targetLanguageFor } from './languages'

/**
 * The model the first-run setup proposes: the first curated recommendation the catalog has. `null`
 * while there is none (catalog unavailable), and the setup then asks the person to choose.
 */
export function proposedModel(list: ModelList | undefined): string | null {
  if (!list) return null
  const ids = new Set(list.models.map((m) => m.id))
  return list.recommended.find((id) => ids.has(id)) ?? null
}

/** The language the setup proposes: the one the person picked for the app, else the system's. */
export function proposedLanguage(
  uiLanguage: string | null | undefined,
  system: readonly string[] | undefined = typeof navigator === 'undefined'
    ? undefined
    : navigator.languages
): string | null {
  for (const tag of [uiLanguage, ...(system ?? [])]) {
    const found = targetLanguageFor(tag)
    if (found) return found
  }
  return null
}
