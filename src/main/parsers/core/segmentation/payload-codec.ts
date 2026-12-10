import type { LineBreakNode, Node, TagNode } from '../types'

/**
 * XLIFF-style nodes <-> payload codec:
 *   <gN>…</gN>  properly nested open/close tag pair (preserves scope when words are reordered)
 *   <xN/>       standalone tag (ASS override or unpaired tag)
 *   <br/>       line break (nth occurrence <-> nth original break)
 * Edge tags that only wrap the cue stay in the skeleton, outside the payload.
 * Intra-word overrides (`Ne{\blur1.5}xt`) are also omitted because LLMs cannot reliably preserve
 * glyph-level effects inside translated words; they are stored in `inline` with their relative
 * segment position and reinserted proportionally (see `reinject`).
 * No escaping is performed: text already matching a marker pattern is flagged and skipped.
 */

export type Marker =
  | { readonly kind: 'pair'; readonly open: TagNode; readonly close: TagNode }
  | { readonly kind: 'single'; readonly node: TagNode }

/** Intra-word override excluded from the payload. */
export interface InlineTag {
  readonly node: TagNode
  /** Text segment index: number of payload markers/`<br/>` preceding this tag. */
  readonly segment: number
  /** Relative position (0..1) within the source segment text. */
  readonly ratio: number
}

export interface Skeleton {
  /** Tags reapplied before the translated content, verbatim. */
  readonly head: readonly Node[]
  /** Tags reapplied after the translated content, verbatim. */
  readonly tail: readonly Node[]
  readonly markers: Readonly<Record<number, Marker>>
  /** Original line breaks in payload order. */
  readonly brs: readonly LineBreakNode[]
  /** Intra-word overrides in original order. */
  readonly inline: readonly InlineTag[]
  /**
   * Vertical text (one character per line break): the payload is plain running text without `<br/>`,
   * and the translation is redistributed one character per `br`, with an empty line between words.
   */
  readonly vertical?: { readonly br: LineBreakNode }
}

export interface BuiltPayload {
  payload: string
  skeleton: Skeleton
}

/** Any match in a TextNode prevents safe cue segmentation. */
export const MARKER_PATTERN = /<\/?g[1-9]\d*>|<x[1-9]\d*\/>|<br\/>/

export function findMarkerCollision(nodes: readonly Node[]): string | null {
  for (const n of nodes) {
    if (n.type !== 'text') continue
    const m = MARKER_PATTERN.exec(n.value)
    if (m) return m[0]
  }
  return null
}

/** Pairs open/close tags by name using stack discipline; unmatched tags are left unpaired. */
function pairTags(nodes: readonly Node[]): Map<number, number> {
  const partner = new Map<number, number>()
  const stack: number[] = []
  nodes.forEach((n, i) => {
    if (n.type !== 'tag' || n.kind === 'override') return
    if (n.kind === 'open') {
      stack.push(i)
      return
    }
    const top = stack[stack.length - 1]
    if (top !== undefined && (nodes[top] as TagNode).name === n.name) {
      stack.pop()
      partner.set(top, i)
      partner.set(i, top)
    }
  })
  return partner
}

/** Counts how many edge tags on each side can leave the payload without splitting a pair. */
function edgeCounts(nodes: readonly Node[], partner: Map<number, number>): [number, number] {
  const n = nodes.length
  let h = 0
  while (h < n && nodes[h].type === 'tag') h++
  let t = 0
  while (t < n - h && nodes[n - 1 - t].type === 'tag') t++

  const inEdge = (j: number): boolean => j < h || j >= n - t
  for (;;) {
    let changed = false
    for (let i = 0; i < h; i++) {
      const p = partner.get(i)
      if (p !== undefined && !inEdge(p)) {
        h = i
        changed = true
        break
      }
    }
    for (let i = n - t; i < n; i++) {
      const p = partner.get(i)
      if (p !== undefined && !inEdge(p)) {
        // Tail is a contiguous suffix: excluding this tag leaves only indices > i.
        t = n - i - 1
        changed = true
        break
      }
    }
    if (!changed) return [h, t]
  }
}

const LETTER_END = /\p{L}$/u
const LETTER_START = /^\p{L}/u

const isOverride = (n: Node | undefined): boolean => n?.type === 'tag' && n.kind === 'override'

/**
 * Override flanked by letters (spanning adjacent overrides), e.g. `Ti{\blur3}me`.
 * Overrides never form pairs, so omitting them from the payload cannot break nesting.
 */
function isIntraWord(nodes: readonly Node[], i: number): boolean {
  if (!isOverride(nodes[i])) return false
  let j = i - 1
  while (isOverride(nodes[j])) j--
  let k = i + 1
  while (isOverride(nodes[k])) k++
  const prev = nodes[j]
  const next = nodes[k]
  return (
    prev?.type === 'text' &&
    next?.type === 'text' &&
    LETTER_END.test(prev.value) &&
    LETTER_START.test(next.value)
  )
}

/** Minimum number of single-character lines for a cue to qualify as vertical text. */
const VERTICAL_MIN_LETTERS = 3

const graphemeSegmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' })
export const graphemes = (s: string): string[] =>
  Array.from(graphemeSegmenter.segment(s), (g) => g.segment)

/**
 * Vertical sign text: `A\Nl\Nl\N\Ny\No\Nu`. The body contains only text and line breaks, each line
 * has at most one visible grapheme, and at least `VERTICAL_MIN_LETTERS` lines are non-empty.
 * Returns the joined phrase (empty line = word space) or `null`.
 */
function verticalText(middle: readonly Node[]): string | null {
  if (!middle.every((n) => n.type === 'text' || n.type === 'br')) return null
  const lines: string[] = ['']
  for (const n of middle) {
    if (n.type === 'br') lines.push('')
    else if (n.type === 'text') lines[lines.length - 1] += n.value
  }
  const chars = lines.map((l) => l.trim())
  if (chars.some((c) => graphemes(c).length > 1)) return null
  if (chars.filter((c) => c !== '').length < VERTICAL_MIN_LETTERS) return null
  return chars
    .map((c) => (c === '' ? ' ' : c))
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
}

export function buildPayload(nodes: readonly Node[]): BuiltPayload {
  const partner = pairTags(nodes)
  const [h, t] = edgeCounts(nodes, partner)
  const end = nodes.length - t

  const middle = nodes.slice(h, end)
  const vertical = verticalText(middle)
  const firstBr = middle.find((n): n is LineBreakNode => n.type === 'br')
  if (vertical !== null && firstBr) {
    return {
      payload: vertical,
      skeleton: {
        head: nodes.slice(0, h),
        tail: nodes.slice(end),
        markers: {},
        brs: [],
        inline: [],
        vertical: { br: firstBr }
      }
    }
  }

  const markers: Record<number, Marker> = {}
  const pairId = new Map<number, number>()
  const brs: LineBreakNode[] = []
  const pending: { node: TagNode; segment: number; offset: number }[] = []
  const segmentLength: number[] = [0]
  let segment = 0
  let next = 1
  let payload = ''
  const nextSegment = (): void => {
    segment++
    segmentLength.push(0)
  }

  for (let i = h; i < end; i++) {
    const node = nodes[i]
    if (node.type === 'text') {
      payload += node.value
      segmentLength[segment] += node.value.length
    } else if (isIntraWord(nodes, i)) {
      pending.push({ node: node as TagNode, segment, offset: segmentLength[segment] })
    } else if (node.type === 'br') {
      nextSegment()
      brs.push(node)
      payload += '<br/>'
    } else {
      nextSegment()
      const p = partner.get(i)
      if (p !== undefined && p >= h && p < end) {
        if (node.kind === 'open') {
          const id = next++
          pairId.set(i, id)
          pairId.set(p, id)
          markers[id] = { kind: 'pair', open: node, close: nodes[p] as TagNode }
          payload += `<g${id}>`
        } else {
          payload += `</g${pairId.get(i)}>`
        }
      } else {
        const id = next++
        markers[id] = { kind: 'single', node }
        payload += `<x${id}/>`
      }
    }
  }

  // Intra-word requires a letter on both sides, so the segment length is never 0.
  const inline = pending.map((t) => ({
    node: t.node,
    segment: t.segment,
    ratio: t.offset / segmentLength[t.segment]
  }))
  return {
    payload,
    skeleton: { head: nodes.slice(0, h), tail: nodes.slice(end), markers, brs, inline }
  }
}

export type Token =
  | { readonly t: 'text'; readonly value: string }
  | { readonly t: 'open'; readonly id: number }
  | { readonly t: 'close'; readonly id: number }
  | { readonly t: 'x'; readonly id: number }
  | { readonly t: 'br' }

const TOKEN = /<g([1-9]\d*)>|<\/g([1-9]\d*)>|<x([1-9]\d*)\/>|<br\/>/g

/** Anything outside the exact marker grammar is treated as text (including `<G1>` or `< g1>`). */
export function tokenizePayload(input: string): Token[] {
  const tokens: Token[] = []
  let last = 0
  for (const m of input.matchAll(TOKEN)) {
    if (m.index > last) tokens.push({ t: 'text', value: input.slice(last, m.index) })
    if (m[1]) tokens.push({ t: 'open', id: Number(m[1]) })
    else if (m[2]) tokens.push({ t: 'close', id: Number(m[2]) })
    else if (m[3]) tokens.push({ t: 'x', id: Number(m[3]) })
    else tokens.push({ t: 'br' })
    last = m.index + m[0].length
  }
  if (last < input.length) tokens.push({ t: 'text', value: input.slice(last) })
  return tokens
}
