import type { PreflightSampleLine, PreflightSamplePart } from '../../shared/ipc-contract'
import { EXCERPT_MAX, visibleControls, type Cue, type SubtitleDocument } from '../parsers'

/** Falas mostradas na confirmação de custo. */
const SAMPLE_SIZE = 4
/** Uma fala curta ("Oh.", "Yes.") não diz nada sobre a faixa: prefere-se uma com texto. */
const MIN_TEXT = 15

function plainLength(cue: Cue<unknown>): number {
  let n = 0
  for (const node of cue.nodes) if (node.type === 'text') n += [...node.value].length
  return n
}

/** Texto original da fala em partes (texto, tag, quebra), com o mesmo limite de `excerpt`. */
export function sampleParts(cue: Cue<unknown>): PreflightSamplePart[] {
  const all: PreflightSamplePart[] = cue.nodes.map((node) =>
    node.type === 'text'
      ? { kind: 'text', text: visibleControls(node.raw ?? node.value) }
      : node.type === 'tag'
        ? { kind: 'tag', text: visibleControls(node.raw) }
        : { kind: 'break', text: '⏎' }
  )
  const total = all.reduce((sum, p) => sum + [...p.text].length, 0)
  if (total <= EXCERPT_MAX) return all

  // Sobra espaço para a reticência; uma tag nunca é cortada ao meio.
  let room = EXCERPT_MAX - 1
  const out: PreflightSamplePart[] = []
  for (const part of all) {
    const chars = [...part.text]
    if (chars.length <= room) {
      out.push(part)
      room -= chars.length
      continue
    }
    if (part.kind === 'text' && room > 0)
      out.push({ kind: 'text', text: chars.slice(0, room).join('') })
    break
  }
  out.push({ kind: 'text', text: '…' })
  return out
}

/**
 * Escolhe até 4 falas entre as que vão à IA (`cueIds`), espalhadas pelo arquivo: o arquivo é
 * dividido em quatro faixas iguais e cada uma dá a primeira fala com texto a partir do meio dela.
 * Nunca a primeira nem a última (abertura e créditos); determinístico para o mesmo arquivo.
 * Com 4 falas ou menos, mostra todas.
 */
export function pickSample(
  doc: SubtitleDocument<unknown>,
  cueIds: readonly number[]
): PreflightSampleLine[] {
  const cues = new Map<number, Cue<unknown>>()
  for (const item of doc.items) if (item.kind === 'cue') cues.set(item.id, item)
  const ids = [...new Set(cueIds)].filter((id) => cues.has(id)).sort((a, b) => a - b)

  const n = ids.length
  const picked: number[] = []
  if (n <= SAMPLE_SIZE) picked.push(...ids)
  else {
    for (let k = 0; k < SAMPLE_SIZE; k++) {
      const start = Math.floor((k * n) / SAMPLE_SIZE)
      const end = Math.floor(((k + 1) * n) / SAMPLE_SIZE)
      const mid = Math.floor((start + end) / 2)
      let at = mid
      for (let i = mid; i < end; i++) {
        if (plainLength(cues.get(ids[i])!) >= MIN_TEXT) {
          at = i
          break
        }
      }
      picked.push(ids[at])
    }
  }

  return picked.map((id) => {
    const cue = cues.get(id)!
    return { cueId: id, line: cue.line, startMs: cue.start.ms, parts: sampleParts(cue) }
  })
}
