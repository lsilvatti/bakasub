import type { LineBreakNode, Node, TagKind, TagNode, TextNode } from './types'

/** `raw` is only for formats that escape text (VTT): marks the node as original even if unchanged. */
export const text = (value: string, raw?: string): TextNode =>
  raw === undefined ? { type: 'text', value } : { type: 'text', value, raw }
export const br = (raw = '\n'): LineBreakNode => ({ type: 'br', raw })
export const tag = (raw: string, name: string, kind: TagKind): TagNode => ({
  type: 'tag',
  raw,
  name,
  kind
})

/** Raw text this node occupies in the source file. */
export function nodeRaw(node: Node): string {
  return node.type === 'text' ? (node.raw ?? node.value) : node.raw
}

/** `escapeText` only applies to TextNodes without `raw` (created by translation or repair). */
export function nodesRaw(nodes: readonly Node[], escapeText?: (value: string) => string): string {
  let out = ''
  for (const n of nodes)
    out += n.type === 'text' && n.raw === undefined && escapeText ? escapeText(n.value) : nodeRaw(n)
  return out
}
