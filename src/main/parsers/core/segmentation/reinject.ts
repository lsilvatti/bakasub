import type { InlineLexer } from '../format'
import { text } from '../nodes'
import type { Cue, Node } from '../types'
import { graphemes, tokenizePayload, type InlineTag } from './payload-codec'
import type { TranslationUnit } from './segmenter'
import { validateTokens, type Issue } from './validator'

export type ApplyResult<F> = { ok: true; cue: Cue<F> } | { ok: false; issues: Issue[] }

/** Validates without building a cue (useful for LLM chunk retries). */
export function validateTranslation(
  unit: TranslationUnit,
  translated: string,
  lexInline: InlineLexer
): Issue[] {
  return validateTokens(unit.skeleton, tokenizePayload(translated), lexInline)
}

/**
 * Returns a new Cue with translated text while preserving timecodes, `leading`, `format`, and
 * original tags (reapplied from the skeleton). Does not trim — whitespace policy belongs to the
 * caller. A translation identical to the payload reproduces the original cue.
 */
export function applyTranslation<F>(
  cue: Cue<F>,
  unit: TranslationUnit,
  translated: string,
  lexInline: InlineLexer
): ApplyResult<F> {
  const tokens = tokenizePayload(translated)
  const issues = validateTokens(unit.skeleton, tokens, lexInline)
  if (issues.length > 0) return { ok: false, issues }

  const { head, tail, markers, brs, inline, vertical } = unit.skeleton
  if (vertical) {
    const body = verticalNodes(translated, vertical.br)
    return { ok: true, cue: { ...cue, nodes: [...head, ...body, ...tail] } }
  }
  const middle: Node[] = []
  let brIndex = 0
  let segment = 0
  let segmentText = ''
  const flush = (): void => {
    middle.push(...withInlineTags(segmentText, inline, segment))
    segmentText = ''
  }
  for (const tok of tokens) {
    if (tok.t === 'text') {
      segmentText += tok.value
      continue
    }
    flush()
    segment++
    switch (tok.t) {
      case 'br':
        middle.push(brs[brIndex++])
        break
      case 'x':
        middle.push((markers[tok.id] as { node: Node }).node)
        break
      case 'open':
        middle.push((markers[tok.id] as { open: Node }).open)
        break
      case 'close':
        middle.push((markers[tok.id] as { close: Node }).close)
        break
    }
  }
  flush()
  return { ok: true, cue: { ...cue, nodes: [...head, ...middle, ...tail] } }
}

/**
 * Vertical text: one grapheme per line with an empty line between words. Edge whitespace is
 * trimmed here because it would produce stray blank lines on the sign.
 */
function verticalNodes(translated: string, br: Node): Node[] {
  const lines = graphemes(translated.replace(/\s+/g, ' ').trim()).map((g) => (g === ' ' ? '' : g))
  const out: Node[] = []
  lines.forEach((line, i) => {
    if (i > 0) out.push(br)
    if (line) out.push(text(line))
  })
  return out
}

const LEADING_LETTER = /^\p{L}/u

/** Segment graphemes and the UTF-16 start offset of each (plus the end offset, `value.length`). */
interface GraphemeMap {
  readonly parts: readonly string[]
  readonly indexAt: ReadonlyMap<number, number>
}

function graphemeMap(value: string): GraphemeMap {
  const parts = graphemes(value)
  const indexAt = new Map<number, number>()
  let offset = 0
  parts.forEach((part, i) => {
    indexAt.set(offset, i)
    offset += part.length
  })
  indexAt.set(offset, parts.length)
  return { parts, indexAt }
}

/**
 * Grapheme boundary `p` flanked by letters, keeping the override inside a word. The letter on each
 * side is the base character of the neighboring grapheme (handles NFD combining marks and surrogates).
 */
function insideWord({ parts, indexAt }: GraphemeMap, p: number): boolean {
  const i = indexAt.get(p)
  if (i === undefined || i === 0 || i === parts.length) return false
  return LEADING_LETTER.test(parts[i - 1]) && LEADING_LETTER.test(parts[i])
}

/**
 * Target offset for an intra-word override: the same relative fraction of the translated segment,
 * snapped to the nearest intra-word grapheme boundary >= `min` (preserving original order).
 * Falls back to the nearest grapheme boundary so it never splits a surrogate pair or combining mark.
 * `min` is guaranteed to be a boundary (0 or a previous `at`).
 */
function placeInline(s: string, map: GraphemeMap, ratio: number, min: number): number {
  const target = Math.min(s.length, Math.max(min, Math.round(ratio * s.length)))
  let nearest = -1
  for (let d = 0; d <= s.length; d++) {
    if (insideWord(map, target + d)) return target + d
    if (target - d >= min && insideWord(map, target - d)) return target - d
    if (nearest < 0) {
      if (map.indexAt.has(target + d)) nearest = target + d
      else if (target - d >= min && map.indexAt.has(target - d)) nearest = target - d
    }
  }
  return nearest < 0 ? s.length : nearest
}

/** Re-inserts a segment's intra-word overrides; never drops an override. */
function withInlineTags(value: string, inline: readonly InlineTag[], segment: number): Node[] {
  const tags = inline.filter((t) => t.segment === segment)
  if (tags.length === 0) return value ? [text(value)] : []
  const map = graphemeMap(value) // Built lazily so Intl.Segmenter is skipped without intra-word overrides.
  const out: Node[] = []
  let cursor = 0
  for (const tag of tags) {
    const at = placeInline(value, map, tag.ratio, cursor)
    if (at > cursor) out.push(text(value.slice(cursor, at)))
    out.push(tag.node)
    cursor = at
  }
  if (cursor < value.length) out.push(text(value.slice(cursor)))
  return out
}
