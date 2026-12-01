import type { HashedUnit } from './context-hash'
import type { DocumentLookup, MemoryHitResult } from './job-memory.service'
import { validateTranslation, type InlineLexer } from '../parsers'

/**
 * Tradução parcial de um documento (nova tentativa das falas que ficaram no original): só
 * `cueIds` são consultados no cache e enviados ao LLM; as demais falas já têm tradução no
 * arquivo gerado e servem apenas de contexto.
 */
export interface LookupScope {
  /** Cues a traduzir (ids do documento de origem). */
  readonly cueIds: ReadonlySet<number>
  /** Payload traduzido de cues fora de `cueIds`, lido do arquivo gerado. Só contexto. */
  readonly pinned: ReadonlyMap<number, string>
}

export interface ScopedLookup extends DocumentLookup {
  /**
   * Traduções fixas (fora do escopo) com a unidade do cue: entram no `<context>` do LLM como as
   * hits, mas não contam como linhas do job e nunca são gravadas no Job Memory.
   */
  readonly context: ReadonlyMap<number, MemoryHitResult>
}

/**
 * Restringe o lookup de um documento inteiro (o hash de contexto precisa da linha anterior, então
 * a consulta é sempre do arquivo todo) às falas do escopo. Misses e cópias do escopo são
 * reagrupados por context hash: um representante de fora do escopo não traduz nada.
 * Uma tradução fixa que não confere com o esqueleto do cue de origem fica fora do contexto.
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
