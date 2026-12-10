import { cuePlainText } from '../core/plain-text'
import type { SubtitleDocument } from '../core/types'
import type { CueOutcome } from './clean-cue'
import { isAllUppercase } from './letter-case'

const LETTER = /\p{L}/u

/**
 * `true` when most cues containing letters are all-uppercase. Measures post-cleanup text so
 * removed descriptions do not count and re-cleaning yields the same result. `outcomes[i]` is the
 * `cleanCue` result for `doc.items[i]` (ignored for non-cues).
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
