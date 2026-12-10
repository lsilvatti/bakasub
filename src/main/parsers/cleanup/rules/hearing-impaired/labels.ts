import { isAllUppercase } from '../../letter-case'
import { flatLines, type FlatLine, type Range } from './flat-text'
import { hasNote } from './lyrics'

export interface SpeakerLabel {
  readonly name: string
  readonly line: number
  /** From the name through the space after the colon; any leading dash is kept. */
  readonly range: Range
}

/**
 * Uppercase name at line start followed by a colon and whitespace or EOL (avoids cutting `RE:Zero`).
 */
const LABEL =
  /^(\s*(?:[-‐‑–—]\s*)?)([\p{Lu}\p{Lt}\p{N}][\p{Lu}\p{Lt}\p{M}\p{N}\p{Zs}.,'’#&-]*?)\s*:(?:\s+|$)/u
const LETTER = /\p{L}/gu
const MIN_LETTERS = 2
/** Common abbreviations and notices shaped like names; compared without dots or spaces. */
const NOT_NAMES: ReadonlySet<string> = new Set([
  'PS',
  'OBS',
  'NOTE',
  'NOTA',
  'WARNING',
  'AVISO',
  'ATENÇÃO'
])

const canBeName = (name: string): boolean =>
  (name.match(LETTER)?.length ?? 0) >= MIN_LETTERS &&
  !NOT_NAMES.has(name.normalize('NFC').replace(/[.\p{Zs}]/gu, ''))

/**
 * Speech introduced by the label: the rest of the line or, if standalone, the next non-empty line.
 * Looking further ahead would let a cut on another line flip the decision on the next pass.
 */
function speechAfter(lines: readonly FlatLine[], i: number, labelLength: number): string {
  const rest = lines[i].text.slice(labelLength)
  return rest || (lines.slice(i + 1).find((line) => line.text.trim() !== '')?.text ?? '')
}

/**
 * Finds speaker labels. Lyric lines (with musical notes) and labels followed by all-uppercase
 * speech are skipped (e.g. `I TOLD HIM: NO` is ambiguous).
 */
export function speakerLabels(flat: string): SpeakerLabel[] {
  const lines = flatLines(flat)
  return lines.flatMap((line, i): SpeakerLabel[] => {
    const match = hasNote(line.text) ? null : LABEL.exec(line.text)
    if (!match) return []
    const [whole, prefix, name] = match
    if (!canBeName(name) || isAllUppercase(speechAfter(lines, i, whole.length))) return []
    return [{ name, line: i, range: [line.start + prefix.length, line.start + whole.length] }]
  })
}
