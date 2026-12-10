import type { UnparsedReason } from '../core/types'
import { splitLines } from '../core/lines'
import { parseTimingLine, type ParsedTiming } from './timing-line'

export interface ScannedCue {
  kind: 'cue'
  /** Starting offset of the block (index line, or timing line if no index). */
  start: number
  /** Ending offset of the block (end of the last line's content, excluding its EOL). */
  end: number
  line: number
  endLine: number
  index: { raw: string; eol: string } | null
  timing: { raw: string; parsed: ParsedTiming }
  /** EOL between the timing line and text ('' when the cue has no text). */
  timingEol: string
  /**
   * Indexless cue glued to a digit-only line kept as the previous cue's text (the number was not
   * `previous index + 1`): ambiguity is reported, never silently resolved.
   */
  ambiguousIndex?: { line: number; value: string }
  /** Text slice: `input.slice(textStart, end)`. Empty when the cue has no text. */
  textStart: number
}

export interface ScannedUnparsed {
  kind: 'unparsed'
  start: number
  end: number
  line: number
  endLine: number
  reason: UnparsedReason
}

export type ScannedItem = ScannedCue | ScannedUnparsed

const BLANK = /^\s*$/
const INDEX = /^\s*\d+\s*$/

/**
 * Splits the file into cues and unparsed blocks, anchored on timing lines ("-->").
 *
 * A cue starts at a valid timing line (preceded, if present, by a digit-only index line). Its text
 * runs until a blank line, another timing line, or a glued index+timing pair. When glued (no blank
 * line), a digit-only line before a timing only counts as an index if it equals `previous index + 1`;
 * otherwise it stays as the previous cue's text. Non-empty lines outside cues become `unparsed` blocks.
 *
 * Offsets guarantee lossless round-tripping: gaps between items (EOL + blank lines) are recovered
 * via `input.slice(prevEnd, item.start)`.
 */
export function scanBlocks(input: string): ScannedItem[] {
  const lines = splitLines(input)
  const items: ScannedItem[] = []

  const isTiming = (i: number): boolean =>
    i < lines.length && parseTimingLine(lines[i].text) !== null
  /** Cue start at `i`: a timing line, or an index line immediately followed by a timing line. */
  const startsCue = (i: number): boolean =>
    isTiming(i) || (i + 1 < lines.length && INDEX.test(lines[i].text) && isTiming(i + 1))

  let i = 0
  while (i < lines.length) {
    if (BLANK.test(lines[i].text)) {
      i++
      continue
    }

    if (startsCue(i)) {
      const indexLine = isTiming(i) ? null : lines[i]
      const t = indexLine ? i + 1 : i
      const timingLine = lines[t]
      const parsed = parseTimingLine(timingLine.text)!

      // Expected index for a glued next cue; if the current cue has no index, any number matches.
      const expected = indexLine ? Number(indexLine.text.trim()) + 1 : null
      const startsGluedCue = (k: number): boolean =>
        isTiming(k) ||
        (k + 1 < lines.length &&
          INDEX.test(lines[k].text) &&
          isTiming(k + 1) &&
          (expected === null || Number(lines[k].text.trim()) === expected))

      let j = t + 1
      while (j < lines.length && !BLANK.test(lines[j].text) && !startsGluedCue(j)) j++
      const prev = i > 0 ? lines[i - 1] : null
      const ambiguousIndex =
        !indexLine && prev && !BLANK.test(prev.text) && INDEX.test(prev.text)
          ? { line: prev.no, value: prev.text.trim() }
          : undefined
      const hasText = j > t + 1
      items.push({
        kind: 'cue',
        start: (indexLine ?? timingLine).start,
        end: hasText ? lines[j - 1].end : timingLine.end,
        line: (indexLine ?? timingLine).no,
        endLine: hasText ? lines[j - 1].no : timingLine.no,
        index: indexLine ? { raw: indexLine.text, eol: indexLine.eol } : null,
        timing: { raw: timingLine.text, parsed },
        ...(ambiguousIndex ? { ambiguousIndex } : {}),
        timingEol: hasText ? timingLine.eol : '',
        textStart: hasText ? lines[t + 1].start : timingLine.end
      })
      i = j
      continue
    }

    // Run of non-empty lines belonging to no cue.
    let j = i
    while (j < lines.length && !BLANK.test(lines[j].text) && !startsCue(j)) j++
    const run = lines.slice(i, j)
    const reason: UnparsedReason = run.some((l) => l.text.includes('-->'))
      ? 'bad-timing'
      : run.length === 1 && INDEX.test(run[0].text)
        ? 'empty-block'
        : 'orphan-text'
    items.push({
      kind: 'unparsed',
      start: run[0].start,
      end: run[run.length - 1].end,
      line: run[0].no,
      endLine: run[run.length - 1].no,
      reason
    })
    i = j
  }
  return items
}
