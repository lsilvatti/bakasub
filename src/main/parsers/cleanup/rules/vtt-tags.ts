import type { Node } from '../../core/types'
import type { CleanupRule } from '../types'

const isTag = (node: Node, name: string, kind: 'open' | 'close'): boolean =>
  node.type === 'tag' && node.name === name && node.kind === kind

/** Index of the tag closing `<rt>` opened at `from` (`</rt>` or `</ruby>`), or -1. */
function rubyTextEnd(nodes: readonly Node[], from: number): number {
  return nodes.findIndex(
    (n, i) => i > from && (isTag(n, 'rt', 'close') || isTag(n, 'ruby', 'close'))
  )
}

/**
 * Removes all cue tags (including internal timestamps) and the contents of `<rt>` (ruby readings
 * that duplicate the base text). An unclosed `<rt>` drops only its tag, never the trailing text.
 */
export const vttTagRule: CleanupRule = {
  removesContent: false,
  apply(nodes) {
    if (!nodes.some((n) => n.type === 'tag')) return nodes
    const out: Node[] = []
    let skipUntil = -1
    nodes.forEach((node, i) => {
      if (node.type === 'br') out.push(node)
      else if (node.type === 'text') {
        if (i >= skipUntil) out.push(node)
      } else if (isTag(node, 'rt', 'open')) skipUntil = Math.max(skipUntil, rubyTextEnd(nodes, i))
    })
    return out
  }
}
