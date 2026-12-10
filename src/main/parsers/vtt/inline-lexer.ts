import { br, tag, text } from '../core/nodes'
import type { Node } from '../core/types'

/** Whitelisted WebVTT cue tags. Classes (`.x`) and annotations remain in `raw`. */
const TAG = /<(\/)?(c|i|b|u|v|lang|ruby|rt)(?=[\s.>])[^<>\r\n]*>/iy
/** Inline karaoke timestamp (`<00:01.500>`); unpaired marker. */
const TIMESTAMP = /<(?:\d{2,}:)?\d{2}:\d{2}\.\d{3}>/y
const ENTITY = /&(?:#(\d{1,7})|#[xX]([0-9a-fA-F]{1,6})|(amp|lt|gt|nbsp|lrm|rlm|quot|apos));/y

const NAMED: Readonly<Record<string, string>> = {
  amp: '&',
  lt: '<',
  gt: '>',
  nbsp: '\u00a0',
  lrm: '\u200e',
  rlm: '\u200f',
  quot: '"',
  apos: "'"
}

function decodeEntity(m: RegExpExecArray): string | null {
  if (m[3]) return NAMED[m[3]]
  const cp = m[1] ? Number(m[1]) : parseInt(m[2], 16)
  // Out-of-range Unicode, surrogate, or NUL: leave literal.
  if (cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) return null
  return String.fromCodePoint(cp)
}

/**
 * Tokenizes WebVTT cue text. Invariants: concatenating `raw ?? value` equals `input`,
 * with no adjacent or empty TextNodes. HTML entities are decoded in `value`.
 */
export function lexVttInline(input: string): Node[] {
  const nodes: Node[] = []
  let value = ''
  let raw = ''
  const flush = (): void => {
    if (raw) nodes.push(text(value, raw))
    value = ''
    raw = ''
  }

  let i = 0
  while (i < input.length) {
    const ch = input[i]
    if (ch === '\n' || ch === '\r') {
      flush()
      const eol = ch === '\r' && input[i + 1] === '\n' ? '\r\n' : ch
      nodes.push(br(eol))
      i += eol.length
      continue
    }
    if (ch === '<') {
      TAG.lastIndex = i
      const m = TAG.exec(input)
      if (m) {
        flush()
        nodes.push(tag(m[0], m[2].toLowerCase(), m[1] ? 'close' : 'open'))
        i += m[0].length
        continue
      }
      TIMESTAMP.lastIndex = i
      const t = TIMESTAMP.exec(input)
      if (t) {
        flush()
        nodes.push(tag(t[0], 'timestamp', 'override'))
        i += t[0].length
        continue
      }
    } else if (ch === '&') {
      ENTITY.lastIndex = i
      const m = ENTITY.exec(input)
      const decoded = m ? decodeEntity(m) : null
      if (m && decoded !== null) {
        value += decoded
        raw += m[0]
        i += m[0].length
        continue
      }
    }
    value += ch
    raw += ch
    i++
  }
  flush()
  return nodes
}

const ESCAPES: Readonly<Record<string, string>> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '\u00a0': '&nbsp;',
  '\u200e': '&lrm;',
  '\u200f': '&rlm;'
}

/** Inverse of the lexer for new text (translations): escapes `-->` as `--&gt;` so output stays valid. */
export function escapeVttText(value: string): string {
  return value.replace(/[&<>\u00a0\u200e\u200f]/g, (c) => ESCAPES[c])
}

const VOICE = /^<v(?:\.[^\s>]*)*[ \t]+([^>]*)>$/i

/** Extracts the speaker from the first `<v Name>` tag, or `undefined` if none. */
export function voiceOf(nodes: readonly Node[]): string | undefined {
  for (const n of nodes) {
    if (n.type !== 'tag' || n.name !== 'v' || n.kind !== 'open') continue
    const name = VOICE.exec(n.raw)?.[1].trim()
    return name || undefined
  }
  return undefined
}
