import type { AppliedFix } from '../core/diagnostics'
import type { RepairOptions, RepairResult } from '../core/format'
import { nodesRaw } from '../core/nodes'
import type { Eol, SubtitleDocument } from '../core/types'
import type { AssCueData } from './types'

const EOL_RE = /\r\n|\r|\n/g

/**
 * Junta a trivia herdada de eventos descartados ao trecho seguinte (`leading` do próximo item
 * ou `doc.trailing`). O evento ocupa uma linha e o EOL que a encerra é o primeiro caractere do
 * trecho seguinte: removê-lo apaga a linha sem deixar linha em branco. Se o evento era a última
 * linha do arquivo (sem EOL final), quem sai é o EOL que o antecedia, no fim de `carry`.
 * Os dois trechos já chegam com EOL unificado: juntar crus poderia fundir um `\r` final com um
 * `\n` inicial num único `\r\n` e engolir uma linha.
 */
function joinAfterDrop(carry: string, next: string, eol: Eol): string {
  if (next.startsWith(eol)) return carry + next.slice(eol.length)
  return (carry.endsWith(eol) ? carry.slice(0, -eol.length) : carry) + next
}

/**
 * Única correção `auto` do ASS: unificar o EOL no dominante. Tempo fora do padrão, `Format:`
 * ausente e fim<início são só relato, e não há trim (espaços finais do `Text` podem importar).
 * O `Text` nunca contém EOL (o evento ocupa uma linha), então só `leading`/`trailing` mudam.
 *
 * Com `unparsed: 'drop'` só a linha do evento sai: o `leading` dele (cabeçalho, `[V4+ Styles]`,
 * `[Fonts]`, `Format:`, `Comment:`, `;`) passa ao item seguinte, como em `repairVtt`.
 */
export function repairAss(
  doc: SubtitleDocument<AssCueData>,
  options: RepairOptions = {}
): RepairResult {
  const eol = doc.meta.dominantEol
  const applied: AppliedFix[] = []
  if (doc.meta.eol === 'mixed') applied.push({ code: 'ASS_EOL_MIXED', line: 1 })

  let out = ''
  /** Trivia (EOL já unificado) de eventos descartados ainda sem dono; `null` = nenhum pendente. */
  let carry: string | null = null
  for (const item of doc.items) {
    const own = item.leading.replace(EOL_RE, eol)
    const leading = carry === null ? own : joinAfterDrop(carry, own, eol)
    carry = null
    if (item.kind === 'unparsed') {
      if (options.unparsed === 'drop') {
        applied.push({
          code: 'ASS_UNPARSEABLE_EVENT',
          ref: { kind: 'block', blockIndex: item.blockIndex },
          line: item.line
        })
        carry = leading
        continue
      }
      out += leading + item.raw
    } else {
      out += leading + item.format.prefix + nodesRaw(item.nodes)
    }
  }
  const trailing = doc.trailing.replace(EOL_RE, eol)
  return { text: out + (carry === null ? trailing : joinAfterDrop(carry, trailing, eol)), applied }
}
