import type { AppliedFix } from '../core/diagnostics'
import type { RepairOptions, RepairResult } from '../core/format'
import { nodesRaw } from '../core/nodes'
import type { Eol, SubtitleDocument } from '../core/types'
import type { AssCueData } from './types'

const EOL_RE = /\r\n|\r|\n/g

/**
 * Joins trivia inherited from dropped events with the following segment (next item's `leading`
 * or `doc.trailing`). Each event occupies one line whose terminating EOL starts `next`; stripping
 * it removes the line without leaving a blank line. If the dropped event was the last line
 * without a trailing EOL, strip the preceding EOL from `carry` instead. Both inputs must already
 * have unified EOLs so a trailing `\r` and leading `\n` cannot merge into a single `\r\n`.
 */
function joinAfterDrop(carry: string, next: string, eol: Eol): string {
  if (next.startsWith(eol)) return carry + next.slice(eol.length)
  return (carry.endsWith(eol) ? carry.slice(0, -eol.length) : carry) + next
}

/**
 * Only automatic fix for ASS: unify EOLs to the dominant one. Non-canonical timestamps, missing
 * `Format:`, and end < start are diagnostic-only; no trimming is done (trailing spaces in `Text`
 * can be significant). Since `Text` never contains EOLs, only `leading`/`trailing` change.
 *
 * With `unparsed: 'drop'`, only the event line is removed; its `leading` trivia (headers,
 * `[V4+ Styles]`, `[Fonts]`, `Format:`, `Comment:`, `;`) is carried to the next item, matching `repairVtt`.
 */
export function repairAss(
  doc: SubtitleDocument<AssCueData>,
  options: RepairOptions = {}
): RepairResult {
  const eol = doc.meta.dominantEol
  const applied: AppliedFix[] = []
  if (doc.meta.eol === 'mixed') applied.push({ code: 'ASS_EOL_MIXED', line: 1 })

  let out = ''
  // Unified-EOL trivia carried from dropped events; null when none pending.
  let carry: string | null = null
  for (const item of doc.items) {
    const own = item.leading.replace(EOL_RE, eol)
    const leading = carry === null ? own : joinAfterDrop(carry, own, eol)
    carry = null
    if (item.kind === 'unparsed') {
      if (options.unparsed === 'drop') {
        applied.push({
          code: 'ASS_UNPARSEABLE_EVENT',
          ref: { kind: 'block', blockIndex: item.blockIndex },
          line: item.line
        })
        carry = leading
        continue
      }
      out += leading + item.raw
    } else {
      out += leading + item.format.prefix + nodesRaw(item.nodes)
    }
  }
  const trailing = doc.trailing.replace(EOL_RE, eol)
  return { text: out + (carry === null ? trailing : joinAfterDrop(carry, trailing, eol)), applied }
}
