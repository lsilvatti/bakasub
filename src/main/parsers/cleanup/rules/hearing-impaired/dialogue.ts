import type { Node } from '../../../core/types'
import { cutText, flatLines, flatText, wholeLine, type Range } from './flat-text'

/** Travessão de diálogo; `--` (interrupção) e `-5` não contam. */
const DASH = /^\s*[-‐‑–—](?![-‐‑–—\d])\s*/u
const LONE_DASH = /^\s*[-‐‑–—]\s*$/u

export interface SettledDialogue {
  readonly nodes: readonly Node[]
  /** Índices das linhas de quem perdeu a fala inteira. */
  readonly removedLines: ReadonlySet<number>
  /** `true` quando a fala dessa linha é de quem abre a cue, e não há outra pessoa nela. */
  readonly speaksAlone: (line: number) => boolean
}

/** Linhas de cada pessoa: um travessão começa a vez; linhas sem ele continuam a anterior. */
function turnsOf(lines: readonly string[]): number[][] {
  const turns: number[][] = []
  lines.forEach((line, i) => {
    if (i === 0 || DASH.test(line)) turns.push([i])
    else turns[turns.length - 1].push(i)
  })
  return turns
}

/**
 * Arruma o diálogo depois dos cortes: sai a vez que perdeu conteúdo e ficou sem fala, sai o
 * travessão que sobrou sozinho e, se restar uma única pessoa, ela perde o travessão.
 */
export function settleDialogue(
  before: readonly Node[],
  after: readonly Node[],
  hasSpeech: (line: string) => boolean
): SettledDialogue {
  const original = flatText(before).split('\n')
  const lines = flatLines(flatText(after))
  const turns = turnsOf(original)
  const changed = (i: number): boolean => lines[i].text !== original[i]

  const ranges: Range[] = []
  const removedLines = new Set<number>()
  const remaining: number[][] = []
  for (const turn of turns) {
    if (turn.some(changed) && !turn.some((i) => hasSpeech(lines[i].text))) {
      for (const i of turn) {
        removedLines.add(i)
        ranges.push(wholeLine(lines[i]))
      }
      continue
    }
    // Uma linha só com tags não é a fala de ninguém.
    if (turn.some((i) => lines[i].text.trim() !== '')) remaining.push(turn)
    for (const i of turn) {
      if (changed(i) && LONE_DASH.test(lines[i].text)) ranges.push(wholeLine(lines[i]))
    }
  }

  if (removedLines.size > 0 && remaining.length === 1) {
    const first = lines[remaining[0][0]]
    const dash = DASH.exec(first.text)
    if (dash) ranges.push([first.start, first.start + dash[0].length])
  }
  const speaks = (i: number): boolean => hasSpeech(lines[i].text)
  const people = remaining.filter((turn) => turn.some(speaks)).length
  const firstSpoken = lines.findIndex((_, i) => !removedLines.has(i) && speaks(i))
  return {
    nodes: cutText(after, ranges),
    removedLines,
    // Um rótulo depois de uma linha já falada é a entrada de outra pessoa, mesmo sem travessão.
    speaksAlone: (line) => people <= 1 && line <= firstSpoken
  }
}
