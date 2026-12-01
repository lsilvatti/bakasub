import type { Eol } from '../core/types'

/** O `(?!\n)` impede que um único `\r\n` conte como duas quebras. */
const ENDS_WITH_BLANK_LINE = /(?:\r\n|\r(?!\n)|\n)[ \t]*(?:\r\n|\r|\n)$/
const LEADING_BLANK_LINES = /^(?:[ \t]*(?:\r\n|\r|\n))+/
const EOLS = /\r\n|\r|\n/g

/** Cabeçalho, NOTE, STYLE ou REGION (VTT). */
const hasTrivia = (gap: string): boolean => /\S/.test(gap)
const lineCount = (gap: string): number => gap.match(EOLS)?.length ?? 0

function withBlankLine(gap: string, eol: Eol): string {
  let out = gap
  while (!ENDS_WITH_BLANK_LINE.test(out)) out += eol
  return out
}

/**
 * Une o texto antes de uma fala removida (`before`) com o que vinha depois dela (`after`). A trivia
 * dos dois lados fica, e o item seguinte sempre sai separado por uma linha em branco: colado, ele
 * poderia ser lido como texto da fala anterior.
 */
export function joinGaps(before: string, after: string, eol: Eol): string {
  if (hasTrivia(after)) {
    const rest = after.replace(LEADING_BLANK_LINES, '')
    return before === '' ? rest : withBlankLine(before, eol) + rest
  }
  // Início do arquivo: não há o que separar.
  if (before === '') return ''
  if (hasTrivia(before)) return withBlankLine(before, eol)
  return withBlankLine(lineCount(after) > lineCount(before) ? after : before, eol)
}

/** O mesmo, no fim do arquivo: sem trivia a preservar, vale o fim original. */
export function joinTrailing(before: string, trailing: string, eol: Eol): string {
  return hasTrivia(before) || hasTrivia(trailing) ? joinGaps(before, trailing, eol) : trailing
}
