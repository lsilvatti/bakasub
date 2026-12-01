import { text } from '../../../core/nodes'
import type { Node } from '../../../core/types'

/** Intervalo `[start, end)` sobre o texto plano da fala. */
export type Range = readonly [start: number, end: number]

export interface FlatLine {
  /** Posição da linha no texto plano. */
  readonly start: number
  readonly text: string
}

/**
 * O que a fala mostra: textos concatenados e `\n` por quebra de linha. Tags ficam de fora, então um
 * trecho pode atravessá-las; é sobre este texto que as regras procuram o que cortar.
 */
export const flatText = (nodes: readonly Node[]): string =>
  nodes.map((n) => (n.type === 'text' ? n.value : n.type === 'br' ? '\n' : '')).join('')

export function flatLines(flat: string): FlatLine[] {
  let start = 0
  return flat.split('\n').map((line) => {
    const out = { start, text: line }
    start += line.length + 1
    return out
  })
}

export const wholeLine = (line: FlatLine): Range => [line.start, line.start + line.text.length]

/**
 * Corta do texto os intervalos dados (podem se sobrepor). Tags e quebras de linha nunca saem. Sem
 * nada a cortar, devolve a própria lista.
 */
export function cutText(nodes: readonly Node[], ranges: readonly Range[]): readonly Node[] {
  if (ranges.length === 0) return nodes
  const sorted = [...ranges].sort((a, b) => a[0] - b[0])
  let changed = false
  let offset = 0
  const out = nodes.flatMap((node): Node[] => {
    if (node.type === 'tag') return [node]
    if (node.type === 'br') {
      offset++
      return [node]
    }
    const from = offset
    const to = (offset += node.value.length)
    let value = ''
    let at = from
    for (const [start, end] of sorted) {
      if (end <= at || start >= to) continue
      if (start > at) value += node.value.slice(at - from, start - from)
      at = Math.min(end, to)
    }
    value += node.value.slice(at - from)
    if (value === node.value) return [node]
    changed = true
    return value ? [text(value)] : []
  })
  return changed ? out : nodes
}
