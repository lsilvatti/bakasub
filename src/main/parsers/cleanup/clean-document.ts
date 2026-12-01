import type { Cue, Item, SubtitleDocument } from '../core/types'
import { cleanCue, type CueOutcome } from './clean-cue'
import { dialectFor } from './dialects'
import { joinGaps, joinTrailing } from './gap'
import { emojiRule } from './rules/emoji'
import type { CleanupDialect, CleanupOptions, CleanupResult, CleanupRule } from './types'

/** Tags antes do conteúdo: o que a remoção juntar é revisto na passada seguinte. */
function rulesFor(options: CleanupOptions, dialect: CleanupDialect): CleanupRule[] {
  return [
    ...(options.removeTags ? [dialect.tagRule] : []),
    ...(options.removeEmoji ? [emojiRule] : [])
  ]
}

/**
 * Limpa a legenda antes da tradução. Pura: devolve um documento novo (ou o próprio, se nada
 * mudou). Falas sem texto visível saem; as que ficam mantêm `id`, `line` e tempos, que continuam
 * apontando para o arquivo original. Só SRT e VTT.
 */
export function cleanDocument<F>(
  doc: SubtitleDocument<F>,
  options: CleanupOptions
): CleanupResult<F> {
  const untouched = { doc, report: { removedCues: 0, changedCues: 0 } }
  const dialect = dialectFor(doc.format)
  if (!dialect) return untouched
  const rules = rulesFor(options, dialect)
  if (rules.length === 0) return untouched

  const eol = doc.meta.dominantEol
  const items: Item<F>[] = []
  let removedCues = 0
  let changedCues = 0
  /** Texto que antecedia as falas removidas, a entregar ao próximo item. */
  let pending: string | null = null

  for (const item of doc.items) {
    const leading: string = pending === null ? item.leading : joinGaps(pending, item.leading, eol)
    const outcome: CueOutcome =
      item.kind === 'cue' ? cleanCue(item.nodes, rules, dialect) : { kind: 'unchanged' }
    if (outcome.kind === 'removed') {
      removedCues++
      pending = leading
      continue
    }
    pending = null
    if (outcome.kind === 'changed') {
      changedCues++
      items.push({ ...(item as Cue<F>), leading, nodes: outcome.nodes })
    } else items.push(leading === item.leading ? item : { ...item, leading })
  }

  if (removedCues === 0 && changedCues === 0) return untouched
  const trailing = pending === null ? doc.trailing : joinTrailing(pending, doc.trailing, eol)
  return { doc: { ...doc, items, trailing }, report: { removedCues, changedCues } }
}
