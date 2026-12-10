import { tag } from '../../core/nodes'
import type { Node } from '../../core/types'
import type { CleanupRule } from '../types'

/** `\an`, `\a`, and `\pos` position the subtitle; `\alpha` does not match (letter after `\a`). */
const POSITION = /^\\(?:an?(?![a-z])|pos[ \t]*\()/

/** Splits an override block on `\` outside parentheses (so `\t(…\fs30)` stays intact). */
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

/** Returns the block with only positioning overrides kept (reusing `node` when unchanged). */
function keepPosition(node: Node & { type: 'tag' }): Node[] {
  const parts = splitOverrides(node.raw.slice(1, -1))
  const kept = parts.filter((p) => POSITION.test(p))
  if (kept.length === parts.length) return [node]
  if (kept.length === 0) return []
  return [tag(`{${kept.map((p) => p.trim()).join('')}}`, '', 'override')]
}

/** Removes HTML-like tags and styling overrides while preserving positioning overrides. */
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
