import { text } from '../core/nodes'
import type { LineBreakNode, Node } from '../core/types'

export interface CueLine {
  /** Line break preceding this line; omitted on the first line. */
  readonly br?: LineBreakNode
  readonly nodes: readonly Node[]
}

export function toLines(nodes: readonly Node[]): CueLine[] {
  const lines: { br?: LineBreakNode; nodes: Node[] }[] = [{ nodes: [] }]
  for (const node of nodes) {
    if (node.type === 'br') lines.push({ br: node, nodes: [] })
    else lines[lines.length - 1].nodes.push(node)
  }
  return lines
}

const fromLines = (lines: readonly CueLine[]): Node[] =>
  lines.flatMap((line, i) => (i > 0 && line.br ? [line.br, ...line.nodes] : [...line.nodes]))

/** Whitespace, invisible format chars (U+200E, U+200D, ...), and control chars are not visible. */
const VISIBLE = /[^\s\p{Cf}\p{Cc}]/u
export const hasVisibleText = (nodes: readonly Node[]): boolean =>
  nodes.some((n) => n.type === 'text' && VISIBLE.test(n.value))

/** Merges adjacent text nodes and drops `raw` so modified lines are re-escaped by the format. */
function mergeText(nodes: readonly Node[]): Node[] {
  const out: Node[] = []
  for (const node of nodes) {
    if (node.type !== 'text') {
      out.push(node)
      continue
    }
    const last = out[out.length - 1]
    if (last?.type === 'text') out[out.length - 1] = text(last.value + node.value)
    else if (node.value) out.push(text(node.value))
  }
  return out
}

/** Allowed inside an "empty" tag pair: plain whitespace or kept override tags. */
const isPairFiller = (node: Node): boolean =>
  node.type === 'text'
    ? /^[ \t]*$/.test(node.value)
    : node.type === 'tag' && node.kind === 'override'

/** Drops empty tag pairs like `<i></i>` (including nested ones), keeping any filler inside. */
function dropEmptyPairs(nodes: readonly Node[]): Node[] {
  const out: Node[] = []
  for (const node of nodes) {
    if (node.type === 'tag' && node.kind === 'close') {
      let i = out.length - 1
      while (i >= 0 && isPairFiller(out[i])) i--
      const open = out[i]
      if (open?.type === 'tag' && open.kind === 'open' && open.name === node.name) {
        out.splice(i, 1)
        continue
      }
    }
    out.push(node)
  }
  return mergeText(out)
}

/** Collapses runs of spaces and trims line edges across tag boundaries. */
function collapseSpaces(nodes: readonly Node[]): Node[] {
  let afterSpace = true
  const out = nodes.map((node): Node => {
    if (node.type !== 'text') return node
    let value = node.value.replace(/[ \t]+/g, ' ')
    if (afterSpace) value = value.replace(/^ /, '')
    if (value) afterSpace = value.endsWith(' ')
    return text(value)
  })
  for (let i = out.length - 1; i >= 0; i--) {
    const node = out[i]
    if (node.type !== 'text') continue
    const value = node.value.replace(/ $/, '')
    out[i] = text(value)
    if (value) break
  }
  return out.filter((n) => n.type !== 'text' || n.value !== '')
}

const tidyLine = (nodes: readonly Node[]): Node[] =>
  collapseSpaces(dropEmptyPairs(mergeText(nodes)))

/**
 * Tidies only modified lines. Lines left without visible text are dropped, and any remaining tags
 * are carried onto the next line (or the previous line at the end of the cue) so positioning and
 * tag pairs are preserved.
 */
export function tidyLines(lines: readonly CueLine[], changed: readonly boolean[]): Node[] {
  const kept: CueLine[] = []
  let carried: readonly Node[] = []
  lines.forEach((line, i) => {
    if (!changed[i] && carried.length === 0) {
      kept.push(line)
      return
    }
    const nodes = tidyLine([...carried, ...line.nodes])
    carried = []
    if (hasVisibleText(nodes)) kept.push({ br: line.br, nodes })
    else carried = nodes
  })
  if (carried.length > 0) {
    const last = kept.pop()
    kept.push({ br: last?.br, nodes: tidyLine([...(last?.nodes ?? []), ...carried]) })
  }
  return fromLines(kept)
}
