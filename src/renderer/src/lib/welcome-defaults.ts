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

/**
 * The target language the setup proposes: the app language when the person chose one, then the
 * system languages in order of preference. The first that is a target language wins, skipping any
 * the person translates from (`sources`, English by default): translating English into English
 * is never proposed. `null` when nothing is left, and the setup then asks the person to choose.
 */
export function proposedLanguage(
  uiLanguage: string | null | undefined,
  sources: readonly string[] | undefined,
  system: readonly string[] | undefined = typeof navigator === 'undefined'
    ? undefined
    : navigator.languages
): string | null {
  const skip = new Set((sources ?? []).map((s) => targetLanguageFor(s) ?? s))
  for (const tag of [uiLanguage, ...(system ?? [])]) {
    const found = targetLanguageFor(tag)
    if (found && !skip.has(found)) return found
  }
  return null
}
