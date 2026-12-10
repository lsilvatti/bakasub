import { speakerOf } from '../core/speaker'
import type { Cue, Item, SubtitleDocument } from '../core/types'
import { cleanCue, type CueOutcome } from './clean-cue'
import { dialectFor } from './dialects'
import { joinGaps, joinTrailing } from './gap'
import { emojiRule } from './rules/emoji'
import { hearingImpairedRule } from './rules/hearing-impaired'
import type { CleanupDialect, CleanupOptions, CleanupResult, CleanupRule } from './types'
import { isMostlyUppercase } from './uppercase'

/** Tags before content: anything merged by tag removal is revisited on the next pass. */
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

const mayHaveLabel = (cue: Cue<unknown>): boolean =>
  cue.nodes.some((n) => n.type === 'text' && n.value.includes(':'))

/** Returns the cleaned cue, promoting the stripped label to `actor` when none was set. */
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
 * Cleans subtitles before translation. Pure: returns a new document (or the same reference if
 * unchanged). Cues without visible text are dropped; kept cues preserve `id`, `line`, and timings
 * pointing to the original file. SRT and VTT only.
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
  // Single `cleanCue` pass per cue. Speaker labels only affect cues containing ":", so only those
  // are re-run if the file is not mostly uppercase.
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
  // Text preceding removed cues, carried forward to the next kept item.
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
