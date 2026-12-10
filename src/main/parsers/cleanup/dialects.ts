import { nodesRaw } from '../core/nodes'
import type { FormatId } from '../core/types'
import { lexInline } from '../srt/inline-lexer'
import { parseTimingLine } from '../srt/timing-line'
import { srtTagRule } from './rules/srt-tags'
import { vttTagRule } from './rules/vtt-tags'
import type { CleanupDialect } from './types'

const EOL_CAPTURE = /(\r\n|\r|\n)/

/** SRT has no escaping: a line that becomes a timing line would split into a new cue on output. */
const defuseTimingLines = (raw: string): string =>
  raw
    .split(EOL_CAPTURE)
    .map((line) => (parseTimingLine(line) ? line.replace('-->', '->') : line))
    .join('')

const SRT: CleanupDialect = {
  tagRule: srtTagRule,
  normalize: (nodes) => lexInline(defuseTimingLines(nodesRaw(nodes)))
}

/** In VTT, edited text drops `raw` and is re-escaped on output, so no new syntax can form. */
const VTT: CleanupDialect = { tagRule: vttTagRule, normalize: (nodes) => nodes }

/** Returns `undefined` for formats cleanup does not touch (ASS/SSA, where tags position text). */
export function dialectFor(format: FormatId): CleanupDialect | undefined {
  if (format === 'srt') return SRT
  if (format === 'vtt') return VTT
  return undefined
}
