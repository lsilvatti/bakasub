import type { Eol } from '../core/types'

/** `(?!\n)` prevents a single `\r\n` from counting as two line breaks. */
const ENDS_WITH_BLANK_LINE = /(?:\r\n|\r(?!\n)|\n)[ \t]*(?:\r\n|\r|\n)$/
const LEADING_BLANK_LINES = /^(?:[ \t]*(?:\r\n|\r|\n))+/
const EOLS = /\r\n|\r|\n/g

/** Header, NOTE, STYLE, or REGION (VTT). */
const hasTrivia = (gap: string): boolean => /\S/.test(gap)
const lineCount = (gap: string): number => gap.match(EOLS)?.length ?? 0

function withBlankLine(gap: string, eol: Eol): string {
  let out = gap
  while (!ENDS_WITH_BLANK_LINE.test(out)) out += eol
  return out
}

/**
 * Merges the gap before a removed cue (`before`) with the gap after it (`after`). Trivia on both
 * sides is preserved, and the next item is always separated by a blank line so it cannot be parsed
 * as part of the preceding cue's text.
 */
export function joinGaps(before: string, after: string, eol: Eol): string {
  if (hasTrivia(after)) {
    const rest = after.replace(LEADING_BLANK_LINES, '')
    return before === '' ? rest : withBlankLine(before, eol) + rest
  }
  // Start of file: nothing to separate.
  if (before === '') return ''
  if (hasTrivia(before)) return withBlankLine(before, eol)
  return withBlankLine(lineCount(after) > lineCount(before) ? after : before, eol)
}

/** End-of-file variant: without trivia to preserve, keep the original trailing text. */
export function joinTrailing(before: string, trailing: string, eol: Eol): string {
  return hasTrivia(before) || hasTrivia(trailing) ? joinGaps(before, trailing, eol) : trailing
}
