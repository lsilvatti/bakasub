import { br, tag, text } from '../core/nodes'
import type { Node } from '../core/types'

/**
 * Whitelisted HTML-like tags; anything else inside `<>` is treated as text
 * (e.g., "<3", "a < b", "<Name>", "<br>"). Attributes remain unparsed in `raw`.
 */
const HTML_TAG = /<(\/)?(i|b|u|s|font|c|v|lang)(?=[\s.>])[^<>\r\n]*>/iy

/** ASS-style override block leaking into SRT. Without `\`, treated as text ("{laughs}"). */
const OVERRIDE = /\{[^{}\r\n]*\\[^{}\r\n]*\}/y

/**
 * Tokenizes cue text. Invariant: concatenating `raw` across returned nodes equals `input`,
 * with no adjacent or empty TextNodes.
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

    if (ch === '\n' || ch === '\r') {
      flush()
      const raw = ch === '\r' && input[i + 1] === '\n' ? '\r\n' : ch
      nodes.push(br(raw))
      i += raw.length
      continue
    }

    if (ch === '<') {
      HTML_TAG.lastIndex = i
      const m = HTML_TAG.exec(input)
      if (m) {
        flush()
        nodes.push(tag(m[0], m[2].toLowerCase(), m[1] ? 'close' : 'open'))
        i += m[0].length
        continue
      }
    } else if (ch === '{') {
      OVERRIDE.lastIndex = i
      const m = OVERRIDE.exec(input)
      if (m) {
        flush()
        nodes.push(tag(m[0], '', 'override'))
        i += m[0].length
        continue
      }
    }

    buf += ch
    i++
  }
  flush()
  return nodes
}
