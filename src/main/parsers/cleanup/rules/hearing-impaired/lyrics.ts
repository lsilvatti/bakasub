import { flatLines, wholeLine, type Range } from './flat-text'

const NOTE = /[♪♫]/
/** Consecutive notes (`♪♪`, `♪ ♪`) count as a single mark; variation selectors are included. */
const MARKS = /[♪♫][︎️]?(?:\s*[♪♫][︎️]?)*/g
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u

export const hasNote = (value: string): boolean => NOTE.test(value)

/**
 * Finds lyric spans. On a line with two or more marks, removes each paired span (and anything after
 * an unpaired mark); a line with a single mark is removed whole. A lyric opened at the start of one
 * line and closed at the end of a later line also removes the lines in between.
 */
export function lyricRanges(flat: string): Range[] {
  const ranges: Range[] = []
  const lines = flatLines(flat)
  // Line index that opened an unclosed lyric block.
  let openedAt: number | null = null

  lines.forEach((line, i) => {
    const marks = [...line.text.matchAll(MARKS)]
    if (marks.length === 0) return
    if (marks.length > 1) {
      openedAt = null
      const end = line.start + line.text.length
      for (let k = 0; k < marks.length; k += 2) {
        const closing = marks[k + 1]
        ranges.push([
          line.start + marks[k].index,
          closing ? line.start + closing.index + closing[0].length : end
        ])
      }
      return
    }
    ranges.push(wholeLine(line))
    const [mark] = marks
    const opens = !LETTER_OR_DIGIT.test(line.text.slice(0, mark.index))
    const closes = !LETTER_OR_DIGIT.test(line.text.slice(mark.index + mark[0].length))
    if (openedAt !== null && closes) {
      ranges.push(...lines.slice(openedAt + 1, i).map(wholeLine))
      openedAt = null
    } else if (opens) openedAt = i
  })
  return ranges
}
