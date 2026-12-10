import type { HashedUnit } from './context-hash'
import type { DocumentLookup, MemoryHitResult } from './job-memory.service'
import { validateTranslation, type InlineLexer } from '../parsers'

/**
 * Partial document translation (retrying lines left untranslated): only `cueIds` are looked up
 * and sent to the LLM; all other lines already have translations in the output file and serve
 * purely as context.
 */
export interface LookupScope {
  /** Cue IDs from the source document to translate. */
  readonly cueIds: ReadonlySet<number>
  /** Translated payloads for cues outside `cueIds`, read from the output file. Context only. */
  readonly pinned: ReadonlyMap<number, string>
}

export interface ScopedLookup extends DocumentLookup {
  /**
   * Pinned translations (out of scope) paired with their cue unit: fed into LLM `<context>` like
   * cache hits, but excluded from job line counts and never written to Job Memory.
   */
  readonly context: ReadonlyMap<number, MemoryHitResult>
}

/**
 * Restricts a full-document lookup (always computed on the whole file because context hashes
 * depend on the preceding line) to the target scope. In-scope misses and copies are regrouped
 * by context hash so an out-of-scope representative is never relied upon. Pinned translations
 * that fail validation against the source skeleton are omitted from context.
 */
export function scopeLookup(
  lookup: DocumentLookup,
  scope: LookupScope,
  lexInline: InlineLexer
): ScopedLookup {
  const inScope = (u: HashedUnit): boolean => scope.cueIds.has(u.cueId)
  const hits = new Map([...lookup.hits].filter(([cueId]) => scope.cueIds.has(cueId)))
  const pending = [...lookup.misses, ...[...lookup.copies.values()].flat()]
  const units = [...pending, ...[...lookup.hits.values()].map((h) => h.unit)]

  const misses: HashedUnit[] = []
  const copies = new Map<number, HashedUnit[]>()
  const representative = new Map<string, number>()
  for (const u of pending.filter(inScope).sort((a, b) => a.cueId - b.cueId)) {
    const rep = representative.get(u.hash)
    if (rep === undefined) {
      representative.set(u.hash, u.cueId)
      misses.push(u)
      continue
    }
    const group = copies.get(rep)
    if (group) group.push(u)
    else copies.set(rep, [u])
  }

  const context = new Map<number, MemoryHitResult>()
  for (const u of units) {
    if (inScope(u)) continue
    const translated = scope.pinned.get(u.cueId)
    if (translated === undefined) continue
    if (validateTranslation(u.unit, translated, lexInline).length > 0) continue
    context.set(u.cueId, { translated, unit: u })
  }
  return { hits, misses, copies, context }
}
