import { cuePlainText } from '../core/plain-text'
import type { SubtitleDocument } from '../core/types'
import { cleanCue } from './clean-cue'
import { isAllUppercase } from './letter-case'
import type { CleanupDialect, CleanupRule } from './types'

const LETTER = /\p{L}/u

/**
 * `true` quando a maioria das falas com letras está toda em maiúsculas. Mede o texto que sobra
 * depois de `rules`: descrições que vão sair não contam, e limpar a saída de novo dá a mesma
 * resposta.
 */
export function isMostlyUppercase(
  doc: SubtitleDocument<unknown>,
  rules: readonly CleanupRule[],
  dialect: CleanupDialect
): boolean {
  let withLetters = 0
  let uppercase = 0
  for (const item of doc.items) {
    if (item.kind !== 'cue') continue
    const outcome = cleanCue(item.nodes, rules, dialect)
    if (outcome.kind === 'removed') continue
    const value = cuePlainText(outcome.kind === 'changed' ? outcome : item)
    if (!LETTER.test(value)) continue
    withLetters++
    if (isAllUppercase(value)) uppercase++
  }
  return uppercase * 2 > withLetters
}
