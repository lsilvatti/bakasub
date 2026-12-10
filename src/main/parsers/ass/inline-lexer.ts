import { br, tag, text } from '../core/nodes'
import type { Node } from '../core/types'

/** Single boolean tag block (`{\i1}`, `{\b0}`, etc.), emitted as an open/close pair. */
const BOOLEAN_BLOCK = /^\{\\([ibus])([01])\}$/

/**
 * Tokenizes an event's `Text` field. Invariant: concatenating all `raw` values equals `input`,
 * with no empty TextNodes and no adjacent TextNodes.
 *
 * - Every `{...}` is a Tag (libass treats slash-less blocks as invisible comments, unlike SRT).
 * - `\N` and `\n` are line breaks (`raw` keeps the two-character escape); `\h` stays in text.
 * - Unclosed `{` is treated as plain text.
 */
export function lexInline(input: string): Node[] {
  const nodes: Node[] = []
  let buf = ''
  const flush = (): void => {
    if (buf) {
      nodes.push(text(buf))
      buf = ''
    }
  }

  let i = 0
  while (i < input.length) {
    const ch = input[i]

    if (ch === '{') {
      const close = input.indexOf('}', i + 1)
      if (close !== -1) {
        flush()
        const raw = input.slice(i, close + 1)
        const bool = BOOLEAN_BLOCK.exec(raw)
        nodes.push(
          bool ? tag(raw, bool[1], bool[2] === '1' ? 'open' : 'close') : tag(raw, '', 'override')
        )
        i = close + 1
        continue
      }
    } else if (ch === '\\' && (input[i + 1] === 'N' || input[i + 1] === 'n')) {
      flush()
      nodes.push(br(input.slice(i, i + 2)))
      i += 2
      continue
    }

    buf += ch
    i++
  }
  flush()
  return nodes
}
