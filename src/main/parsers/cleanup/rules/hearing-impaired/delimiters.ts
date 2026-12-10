import type { Range } from './flat-text'

const CLOSER_OF: Readonly<Record<string, string>> = {
  '(': ')',
  '[': ']',
  '{': '}',
  '（': '）',
  '［': '］',
  '【': '】'
}
const CLOSERS: ReadonlySet<string> = new Set(Object.values(CLOSER_OF))
/** Before a line-leading span, only a dialogue dash (or other removed spans) may appear. */
const LINE_PREFIX = /^\s*(?:[-‐‑–—]\s*)?$/u
const COLON = /^[^\S\n]*:(?:[^\S\n]+|(?=\n|$))/
/** Standalone emoticons (`:(`, `;)`, `:-(`) neither open nor close spans; `(listen:)` is not one. */
const EMOTICON = /(?<!\S)[:;]-?[()]+(?![\p{L}\p{N}])/gu

function emoticonParentheses(flat: string): ReadonlySet<number> {
  const positions = new Set<number>()
  for (const match of flat.matchAll(EMOTICON)) {
    const end = match.index + match[0].length
    for (let i = match.index; i < end; i++) {
      if (flat[i] === '(' || flat[i] === ')') positions.add(i)
    }
  }
  return positions
}

function startsLine(flat: string, start: number, ranges: readonly Range[]): boolean {
  let before = ''
  for (let i = flat.lastIndexOf('\n', start - 1) + 1; i < start; i++) {
    if (!ranges.some(([from, to]) => i >= from && i < to)) before += flat[i]
  }
  return LINE_PREFIX.test(before)
}

/** In `[Man]: Hi` or `(Man): Hi` at line start, the colon belongs to the label and is removed too. */
function takeLabelColons(flat: string, ranges: readonly Range[]): Range[] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0])
  // In order: in `[a]: [b]: x`, the second span only starts the line after the first takes its colon.
  sorted.forEach(([start, end], i) => {
    if (!/[\])]/.test(flat[end - 1]) || !startsLine(flat, start, sorted)) return
    const colon = COLON.exec(flat.slice(end))
    if (colon) sorted[i] = [start, end + colon[0].length]
  })
  return sorted
}

/**
 * Delimited spans including their delimiters (and the trailing colon of a line-leading `[…]:` or
 * `(…):`). Only matched pairs are returned; unmatched delimiters stay. `{…}` containing a backslash
 * is treated as an override tag, not a description.
 */
export function delimitedRanges(flat: string): Range[] {
  const ranges: Range[] = []
  const open: { closer: string; at: number }[] = []
  const emoticons = emoticonParentheses(flat)
  for (let i = 0; i < flat.length; i++) {
    if (emoticons.has(i)) continue
    const ch = flat[i]
    if (Object.hasOwn(CLOSER_OF, ch)) open.push({ closer: CLOSER_OF[ch], at: i })
    else if (CLOSERS.has(ch)) {
      const k = open.findLastIndex((o) => o.closer === ch)
      if (k < 0) continue
      const { at } = open[k]
      open.length = k
      if (ch !== '}' || !flat.slice(at, i).includes('\\')) ranges.push([at, i + 1])
    }
  }
  return takeLabelColons(flat, ranges)
}
