import { isAllUppercase } from '../../letter-case'
import { flatLines, type FlatLine, type Range } from './flat-text'
import { hasNote } from './lyrics'

export interface SpeakerLabel {
  readonly name: string
  /** Índice da linha onde o rótulo está. */
  readonly line: number
  /** Do nome até o espaço depois dos dois-pontos; o travessão antes dele fica. */
  readonly range: Range
}

/**
 * Nome em maiúsculas no começo da linha, seguido de dois-pontos e de espaço ou fim de linha (para
 * não cortar `RE:Zero`).
 */
const LABEL =
  /^(\s*(?:[-‐‑–—]\s*)?)([\p{Lu}\p{Lt}\p{N}][\p{Lu}\p{Lt}\p{M}\p{N}\p{Zs}.,'’#&-]*?)\s*:(?:\s+|$)/u
const LETTER = /\p{L}/gu
const MIN_LETTERS = 2
/** Abreviações e avisos comuns que têm a forma de um nome. Comparados sem pontos nem espaços. */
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
 * O que o rótulo anuncia: o resto da linha ou, se o rótulo está sozinho, a linha seguinte. Olhar
 * mais longe faria um corte em outra linha mudar a decisão na passada seguinte.
 */
function speechAfter(lines: readonly FlatLine[], i: number, labelLength: number): string {
  const rest = lines[i].text.slice(labelLength)
  return rest || (lines.slice(i + 1).find((line) => line.text.trim() !== '')?.text ?? '')
}

/**
 * Rótulos de quem fala. Linhas de letra (com nota) não são tocadas, nem um rótulo seguido de fala
 * toda em maiúsculas: em `I TOLD HIM: NO` não dá para saber se há um nome.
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
