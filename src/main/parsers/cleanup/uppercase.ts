import { cuePlainText } from '../core/plain-text'
import type { SubtitleDocument } from '../core/types'
import type { CueOutcome } from './clean-cue'
import { isAllUppercase } from './letter-case'

const LETTER = /\p{L}/u

/**
 * `true` quando a maioria das falas com letras está toda em maiúsculas. Mede o texto que sobra
 * depois da limpeza: descrições que vão sair não contam, e limpar a saída de novo dá a mesma
 * resposta. `outcomes[i]` é o resultado de `cleanCue` para `doc.items[i]` (ignorado se não for fala).
 */
export function isMostlyUppercase(
  doc: SubtitleDocument<unknown>,
  outcomes: readonly (CueOutcome | undefined)[]
): boolean {
  let withLetters = 0
  let uppercase = 0
  for (const [i, item] of doc.items.entries()) {
    const outcome = outcomes[i]
    if (item.kind !== 'cue' || !outcome) continue
    if (outcome.kind === 'removed') continue
    const value = cuePlainText(outcome.kind === 'changed' ? outcome : item)
    if (!LETTER.test(value)) continue
    withLetters++
    if (isAllUppercase(value)) uppercase++
  }
  return uppercase * 2 > withLetters
}
