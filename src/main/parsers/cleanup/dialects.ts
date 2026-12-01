import { nodesRaw } from '../core/nodes'
import type { FormatId } from '../core/types'
import { lexInline } from '../srt/inline-lexer'
import { parseTimingLine } from '../srt/timing-line'
import { srtTagRule } from './rules/srt-tags'
import { vttTagRule } from './rules/vtt-tags'
import type { CleanupDialect } from './types'

const EOL_CAPTURE = /(\r\n|\r|\n)/

/** O SRT não tem escape: uma linha que passe a ser um timing criaria uma fala nova na saída. */
const defuseTimingLines = (raw: string): string =>
  raw
    .split(EOL_CAPTURE)
    .map((line) => (parseTimingLine(line) ? line.replace('-->', '->') : line))
    .join('')

const SRT: CleanupDialect = {
  tagRule: srtTagRule,
  normalize: (nodes) => lexInline(defuseTimingLines(nodesRaw(nodes)))
}

/** No VTT o texto editado perde o `raw` e sai escapado, então nada novo se forma. */
const VTT: CleanupDialect = { tagRule: vttTagRule, normalize: (nodes) => nodes }

/** `undefined`: formato que a limpeza não toca (ASS/SSA, onde as tags posicionam o texto). */
export function dialectFor(format: FormatId): CleanupDialect | undefined {
  if (format === 'srt') return SRT
  if (format === 'vtt') return VTT
  return undefined
}
