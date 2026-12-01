import { tag } from '../../core/nodes'
import type { Node } from '../../core/types'
import type { CleanupRule } from '../types'

/** `\an`, `\a` e `\pos` posicionam a legenda; `\alpha` não casa (letra depois de `\a`). */
const POSITION = /^\\(?:an?(?![a-z])|pos[ \t]*\()/

/** Overrides do bloco, separados nas `\` de fora dos parênteses (`\t(…\fs30)` é um só). */
function splitOverrides(body: string): string[] {
  const parts: string[] = []
  let depth = 0
  let start = 0
  for (let i = 0; i < body.length; i++) {
    const ch = body[i]
    if (ch === '(') depth++
    else if (ch === ')') depth = Math.max(0, depth - 1)
    else if (ch === '\\' && depth === 0) {
      parts.push(body.slice(start, i))
      start = i
    }
  }
  parts.push(body.slice(start))
  return parts.filter((p) => p !== '')
}

/** O bloco só com os overrides de posição: o próprio nó, um novo, ou nenhum. */
function keepPosition(node: Node & { type: 'tag' }): Node[] {
  const parts = splitOverrides(node.raw.slice(1, -1))
  const kept = parts.filter((p) => POSITION.test(p))
  if (kept.length === parts.length) return [node]
  if (kept.length === 0) return []
  return [tag(`{${kept.map((p) => p.trim()).join('')}}`, '', 'override')]
}

/** Remove as tags HTML-like e os overrides de estilo; a posição fica. */
export const srtTagRule: CleanupRule = {
  removesContent: false,
  apply(nodes) {
    const out = nodes.flatMap((node): Node[] => {
      if (node.type !== 'tag') return [node]
      return node.kind === 'override' ? keepPosition(node) : []
    })
    const same = out.length === nodes.length && out.every((n, i) => n === nodes[i])
    return same ? nodes : out
  }
}
