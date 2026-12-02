import type { PreflightSampleLine, PreflightSamplePart } from '../../shared/ipc-contract'
import { EXCERPT_MAX, visibleControls, type Cue, type SubtitleDocument } from '../parsers'

/** Uma fala curta ("Oh.", "Yes.") não diz nada sobre a faixa: prefere-se uma com texto. */
const MIN_TEXT = 15
/** Mais que isso não cabe em duas linhas de legenda na faixa da tela. */
const MAX_TEXT = 90
const MAX_ROWS = 2
/**
 * Placa ou letreiro (posição, movimento, fonte, rotação, recorte) e desenho vetorial: nada disso
 * parece uma fala na tela.
 */
const SIGN = /\\(?:pos|move|org|i?clip|fn|fr[xyz]?|p0*[1-9])/
const LETTER = /\p{L}/u

/** Texto da fala sem tags, em linhas (as quebras da legenda). */
function rows(cue: Cue<unknown>): string[] {
  const out = ['']
  for (const node of cue.nodes) {
    if (node.type === 'br') out.push('')
    else if (node.type === 'text') out[out.length - 1] += node.value
  }
  return out.map((r) => r.trim()).filter(Boolean)
}

const isSign = (cue: Cue<unknown>): boolean =>
  cue.nodes.some((n) => n.type === 'tag' && SIGN.test(n.raw))

/**
 * Só o texto da fala (sem tags), em partes de texto e quebra, com o mesmo limite de `excerpt`
 * (120 caracteres, `…` no fim) e os controles visíveis.
 */
export function sampleParts(cue: Cue<unknown>): PreflightSamplePart[] {
  const out: PreflightSamplePart[] = []
  let room = EXCERPT_MAX
  for (const [i, row] of rows(cue).entries()) {
    if (i > 0) out.push({ kind: 'break', text: '⏎' })
    const chars = [...visibleControls(row)]
    if (chars.length <= room) {
      out.push({ kind: 'text', text: chars.join('') })
      room -= chars.length
      continue
    }
    out.push({ kind: 'text', text: `${chars.slice(0, Math.max(room - 1, 0)).join('')}…` })
    break
  }
  return out
}

/**
 * A fala mostrada como legenda na confirmação de custo: uma só, entre as que vão à IA (`cueIds`).
 * Precisa ter letras e não ser placa nem desenho; prefere um diálogo que caiba em duas linhas
 * (15 a 90 caracteres). Entre as candidatas, a primeira a partir do meio do arquivo (longe da
 * abertura e dos créditos), senão a última antes dele. Determinístico; vazio se nenhuma serve.
 */
export function pickSample(
  doc: SubtitleDocument<unknown>,
  cueIds: readonly number[]
): PreflightSampleLine[] {
  const cues = new Map<number, Cue<unknown>>()
  for (const item of doc.items) if (item.kind === 'cue') cues.set(item.id, item)
  const sent = [...new Set(cueIds)]
    .filter((id) => cues.has(id))
    .sort((a, b) => a - b)
    .map((id) => cues.get(id)!)
    .filter((cue) => !isSign(cue))

  const good = (cue: Cue<unknown>): boolean => {
    const r = rows(cue)
    const length = [...r.join(' ')].length
    return (
      r.length <= MAX_ROWS && length >= MIN_TEXT && length <= MAX_TEXT && LETTER.test(r.join(''))
    )
  }
  const readable = (cue: Cue<unknown>): boolean => LETTER.test(rows(cue).join(''))

  const mid = Math.floor(sent.length / 2)
  const around = (ok: (cue: Cue<unknown>) => boolean): Cue<unknown> | undefined =>
    sent.slice(mid).find(ok) ?? sent.slice(0, mid).findLast(ok)
  const cue = around(good) ?? around(readable)
  if (!cue) return []
  return [{ cueId: cue.id, line: cue.line, startMs: cue.start.ms, parts: sampleParts(cue) }]
}
