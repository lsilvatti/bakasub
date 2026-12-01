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
/** Antes de um trecho no começo da linha só pode haver o travessão (ou outros trechos que saem). */
const LINE_PREFIX = /^\s*(?:[-‐‑–—]\s*)?$/u
const COLON = /^[^\S\n]*:(?:[^\S\n]+|(?=\n|$))/
/** `:(`, `;)`, `:-(`: soltos no texto, não abrem nem fecham trecho. `(escute:)` não é um. */
const EMOTICON = /(?<!\S)[:;]-?[()]+(?![\p{L}\p{N}])/gu

/** Posições dos parênteses que fazem parte de um emoticon. */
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

/** Em `[Man]: Oi` ou `(Man): Oi`, no começo da linha, os dois-pontos são do rótulo e vão junto. */
function takeLabelColons(flat: string, ranges: readonly Range[]): Range[] {
  const sorted = [...ranges].sort((a, b) => a[0] - b[0])
  // Em ordem: em `[a]: [b]: x`, o segundo só começa a linha depois de o primeiro levar o seu.
  sorted.forEach(([start, end], i) => {
    if (!/[\])]/.test(flat[end - 1]) || !startsLine(flat, start, sorted)) return
    const colon = COLON.exec(flat.slice(end))
    if (colon) sorted[i] = [start, end + colon[0].length]
  })
  return sorted
}

/**
 * Trechos delimitados, com os delimitadores (e os dois-pontos de um `[…]:` ou `(…):` no começo da
 * linha). Só pares completos: um abre sem fecha (ou o contrário) fica no texto. `{…}` com barra
 * invertida é override, não descrição.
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
