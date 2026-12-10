import type { Node } from '../core/types'
import { hasVisibleText, tidyLines, toLines } from './tidy'
import type { CleanupDialect, CleanupRule, CueFindings } from './types'

export type CueOutcome =
  | { readonly kind: 'unchanged' }
  | {
      readonly kind: 'changed'
      readonly nodes: readonly Node[]
      /** The single speaker label stripped from a single-speaker cue; omitted when ambiguous. */
      readonly speaker?: string
    }
  | { readonly kind: 'removed' }

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u

const plainText = (nodes: readonly Node[]): string =>
  nodes.map((n) => (n.type === 'text' ? n.value : ' ')).join('')

const sameNodes = (a: readonly Node[], b: readonly Node[]): boolean =>
  a.length === b.length && a.every((n, i) => n === b[i])

/**
 * Applies rules until a fixed point: stripping a tag can merge adjacent text into another tag
 * or emoji, and cleaning twice must equal cleaning once. Each changing pass shortens the text,
 * so the loop always terminates.
 */
export function cleanCue(
  original: readonly Node[],
  rules: readonly CleanupRule[],
  dialect: CleanupDialect
): CueOutcome {
  let nodes = original
  let lostContent = false
  const findings: CueFindings = { speakers: [], severalPeople: false }
  for (;;) {
    let next = nodes
    for (const rule of rules) {
      const result = rule.apply(next, findings)
      if (result !== next && rule.removesContent) lostContent = true
      next = result
    }
    if (next === nodes) break
    const before = toLines(nodes)
    const after = toLines(next)
    const changed = after.map((line, i) => !sameNodes(line.nodes, before[i].nodes))
    nodes = dialect.normalize(tidyLines(after, changed))
  }

  if (nodes === original) return { kind: 'unchanged' }
  if (!hasVisibleText(nodes)) return { kind: 'removed' }
  if (lostContent) {
    const left = plainText(nodes)
    if (!LETTER_OR_DIGIT.test(left) && !rules.some((r) => r.spares?.(left)))
      return { kind: 'removed' }
  }
  const [speaker, ...others] = findings.speakers
  const known = speaker && others.length === 0 && !findings.severalPeople
  return { kind: 'changed', nodes, ...(known ? { speaker } : {}) }
}
