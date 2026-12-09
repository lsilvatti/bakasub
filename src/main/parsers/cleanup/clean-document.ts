import { speakerOf } from '../core/speaker'
import type { Cue, Item, SubtitleDocument } from '../core/types'
import { cleanCue, type CueOutcome } from './clean-cue'
import { dialectFor } from './dialects'
import { joinGaps, joinTrailing } from './gap'
import { emojiRule } from './rules/emoji'
import { hearingImpairedRule } from './rules/hearing-impaired'
import type { CleanupDialect, CleanupOptions, CleanupResult, CleanupRule } from './types'
import { isMostlyUppercase } from './uppercase'

/** Tags antes do conteúdo: o que a remoção juntar é revisto na passada seguinte. */
function rulesFor(
  options: CleanupOptions,
  dialect: CleanupDialect,
  labels: boolean
): CleanupRule[] {
  const { keepLyrics } = options
  return [
    ...(options.removeTags ? [dialect.tagRule] : []),
    ...(options.hearingImpaired ? [hearingImpairedRule({ keepLyrics, labels })] : []),
    ...(options.removeEmoji ? [emojiRule] : [])
  ]
}

/** Rótulo de falante exige ":" no texto visível. */
const mayHaveLabel = (cue: Cue<unknown>): boolean =>
  cue.nodes.some((n) => n.type === 'text' && n.value.includes(':'))

/** A cue limpa; o rótulo tirado vira o falante quando o formato não trazia um. */
function changedCue<F>(
  cue: Cue<F>,
  leading: string,
  outcome: CueOutcome & { kind: 'changed' }
): Cue<F> {
  const { nodes, speaker } = outcome
  const named = speaker && !speakerOf(cue.actor) ? { actor: speaker } : {}
  return { ...cue, leading, nodes, ...named }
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
  const withoutLabels = rulesFor(options, dialect, false)
  if (withoutLabels.length === 0) return untouched
  // Uma única passada de `cleanCue` por fala. O rótulo de falante só muda o resultado de falas com
  // ":" no texto; só essas são refeitas quando a decisão do arquivo é usar rótulos.
  const outcomes: (CueOutcome | undefined)[] = doc.items.map((item) =>
    item.kind === 'cue' ? cleanCue(item.nodes, withoutLabels, dialect) : undefined
  )
  if (options.hearingImpaired && !isMostlyUppercase(doc, outcomes)) {
    const withLabels = rulesFor(options, dialect, true)
    doc.items.forEach((item, i) => {
      if (item.kind === 'cue' && mayHaveLabel(item))
        outcomes[i] = cleanCue(item.nodes, withLabels, dialect)
    })
  }

  const eol = doc.meta.dominantEol
  const items: Item<F>[] = []
  let removedCues = 0
  let changedCues = 0
  /** Texto que antecedia as falas removidas, a entregar ao próximo item. */
  let pending: string | null = null

  for (const [i, item] of doc.items.entries()) {
    const leading: string = pending === null ? item.leading : joinGaps(pending, item.leading, eol)
    const outcome: CueOutcome = outcomes[i] ?? { kind: 'unchanged' }
    if (outcome.kind === 'removed') {
      removedCues++
      pending = leading
      continue
    }
    pending = null
    if (outcome.kind === 'changed') {
      changedCues++
      items.push(changedCue(item as Cue<F>, leading, outcome))
    } else items.push(leading === item.leading ? item : { ...item, leading })
  }

  if (removedCues === 0 && changedCues === 0) return untouched
  const trailing = pending === null ? doc.trailing : joinTrailing(pending, doc.trailing, eol)
  return { doc: { ...doc, items, trailing }, report: { removedCues, changedCues } }
}
