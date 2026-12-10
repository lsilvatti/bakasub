import type { CleanupRule } from '../../types'
import { delimitedRanges } from './delimiters'
import { settleDialogue } from './dialogue'
import { cutText, flatText } from './flat-text'
import { speakerLabels } from './labels'
import { hasNote, lyricRanges } from './lyrics'

export interface HearingImpairedOptions {
  readonly keepLyrics: boolean
  /** `false` for all-uppercase files where speaker labels cannot be distinguished from speech. */
  readonly labels: boolean
}

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u

/** Hearing-impaired cleanup: delimited spans, lyrics (unless kept), and speaker labels. */
export function hearingImpairedRule({ keepLyrics, labels }: HearingImpairedOptions): CleanupRule {
  const spares = keepLyrics ? hasNote : undefined
  const hasSpeech = (line: string): boolean => LETTER_OR_DIGIT.test(line) || !!spares?.(line)

  return {
    removesContent: true,
    spares,
    apply(nodes, findings) {
      let out = cutText(nodes, delimitedRanges(flatText(nodes)))
      if (!keepLyrics) out = cutText(out, lyricRanges(flatText(out)))
      const found = labels ? speakerLabels(flatText(out)) : []
      out = cutText(
        out,
        found.map((label) => label.range)
      )
      if (out === nodes) return nodes

      const settled = settleDialogue(nodes, out, hasSpeech)
      for (const label of found) {
        if (settled.removedLines.has(label.line)) continue
        findings.speakers.push(label.name)
        if (!settled.speaksAlone(label.line)) findings.severalPeople = true
      }
      return settled.nodes
    }
  }
}
