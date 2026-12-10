import type { Node } from '../../../core/types'
import { cutText, flatLines, flatText, wholeLine, type Range } from './flat-text'

/** Dialogue dash; `--` (interruption) and `-5` do not count. */
const DASH = /^\s*[-‐‑–—](?![-‐‑–—\d])\s*/u
const LONE_DASH = /^\s*[-‐‑–—]\s*$/u

export interface SettledDialogue {
  readonly nodes: readonly Node[]
  /** Indices of lines belonging to a speaker whose entire turn was removed. */
  readonly removedLines: ReadonlySet<number>
  /** `true` when this line belongs to the cue's opening speaker and no other speaker remains. */
  readonly speaksAlone: (line: number) => boolean
}

/** Groups lines by speaker turn: a dash starts a new turn; subsequent dashless lines continue it. */
function turnsOf(lines: readonly string[]): number[][] {
  const turns: number[][] = []
  lines.forEach((line, i) => {
    if (i === 0 || DASH.test(line)) turns.push([i])
    else turns[turns.length - 1].push(i)
  })
  return turns
}

/**
 * Reconciles dialogue dashes after cuts: removes any turn left without speech, drops stray lone
 * dashes, and removes the leading dash when only a single speaker remains.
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
    // A tag-only line is not anyone's speech.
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
    // A label after an already spoken line introduces a second speaker, even without a dash.
    speaksAlone: (line) => people <= 1 && line <= firstSpoken
  }
}
