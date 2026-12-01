import type { Node } from '../../core/types'
import type { CleanupRule } from '../types'

const isTag = (node: Node, name: string, kind: 'open' | 'close'): boolean =>
  node.type === 'tag' && node.name === name && node.kind === kind

/** Índice de quem fecha o `<rt>` aberto em `from` (`</rt>` ou `</ruby>`), ou -1. */
function rubyTextEnd(nodes: readonly Node[], from: number): number {
  return nodes.findIndex(
    (n, i) => i > from && (isTag(n, 'rt', 'close') || isTag(n, 'ruby', 'close'))
  )
}

/**
 * Remove todas as tags de cue (inclusive timestamps internos) e o conteúdo de `<rt>`, que é a
 * leitura repetida do texto base. Um `<rt>` sem fechamento perde só a tag, nunca o texto.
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
