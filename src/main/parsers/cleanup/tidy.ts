import { text } from '../core/nodes'
import type { LineBreakNode, Node } from '../core/types'

/** Linha física de uma fala. */
export interface CueLine {
  /** Quebra que antecede a linha; ausente na primeira. */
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

/** Espaço, formatação invisível (U+200E, U+200D…) e controles não aparecem na tela. */
const VISIBLE = /[^\s\p{Cf}\p{Cc}]/u
export const hasVisibleText = (nodes: readonly Node[]): boolean =>
  nodes.some((n) => n.type === 'text' && VISIBLE.test(n.value))

/** Junta textos vizinhos e descarta o `raw`: texto de linha alterada é reescapado pelo formato. */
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

/** Pode ficar dentro de um par "vazio": espaço comum ou override (que é mantido). */
const isPairFiller = (node: Node): boolean =>
  node.type === 'text'
    ? /^[ \t]*$/.test(node.value)
    : node.type === 'tag' && node.kind === 'override'

/** Remove `<i></i>` e afins, inclusive aninhados; o recheio permanece. */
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

/** Colapsa espaços e apara as pontas da linha, atravessando tags. */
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
 * Arruma só as linhas alteradas. A que ficou sem texto visível sai, e as tags que sobraram nela
 * passam para a linha seguinte (ou para a anterior, no fim da fala): posição e pares não se perdem.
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
