import { flatLines, wholeLine, type Range } from './flat-text'

const NOTE = /[♪♫]/
/** Notas seguidas (`♪♪`, `♪ ♪`) contam como uma marca só; o seletor de variação vai junto. */
const MARKS = /[♪♫][︎️]?(?:\s*[♪♫][︎️]?)*/g
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u

export const hasNote = (value: string): boolean => NOTE.test(value)

/**
 * Trechos de letra. Numa linha com duas ou mais marcas, sai o que está entre cada par (e o que
 * segue uma marca sem par); a linha com uma marca só sai inteira. Uma letra aberta no começo de
 * uma linha e fechada no fim de outra leva junto as linhas do meio.
 */
export function lyricRanges(flat: string): Range[] {
  const ranges: Range[] = []
  const lines = flatLines(flat)
  /** Linha que abriu uma letra ainda sem fechamento. */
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
