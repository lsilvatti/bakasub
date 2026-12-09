import type { InlineLexer } from '../format'
import { text } from '../nodes'
import type { Cue, Node } from '../types'
import { graphemes, tokenizePayload, type InlineTag } from './payload-codec'
import type { TranslationUnit } from './segmenter'
import { validateTokens, type Issue } from './validator'

export type ApplyResult<F> = { ok: true; cue: Cue<F> } | { ok: false; issues: Issue[] }

/** Valida sem montar nada (útil para o retry de chunk do LLM). */
export function validateTranslation(
  unit: TranslationUnit,
  translated: string,
  lexInline: InlineLexer
): Issue[] {
  return validateTokens(unit.skeleton, tokenizePayload(translated), lexInline)
}

/**
 * Devolve um novo Cue com o texto traduzido; timecodes, `leading`, `format` e as tags originais
 * (reaplicadas a partir do esqueleto) permanecem intactos. Não faz trim: isso é política do
 * chamador. Uma tradução idêntica ao payload reproduz o cue original.
 */
export function applyTranslation<F>(
  cue: Cue<F>,
  unit: TranslationUnit,
  translated: string,
  lexInline: InlineLexer
): ApplyResult<F> {
  const tokens = tokenizePayload(translated)
  const issues = validateTokens(unit.skeleton, tokens, lexInline)
  if (issues.length > 0) return { ok: false, issues }

  const { head, tail, markers, brs, inline, vertical } = unit.skeleton
  if (vertical) {
    const body = verticalNodes(translated, vertical.br)
    return { ok: true, cue: { ...cue, nodes: [...head, ...body, ...tail] } }
  }
  const middle: Node[] = []
  let brIndex = 0
  let segment = 0
  let segmentText = ''
  const flush = (): void => {
    middle.push(...withInlineTags(segmentText, inline, segment))
    segmentText = ''
  }
  for (const tok of tokens) {
    if (tok.t === 'text') {
      segmentText += tok.value
      continue
    }
    flush()
    segment++
    switch (tok.t) {
      case 'br':
        middle.push(brs[brIndex++])
        break
      case 'x':
        middle.push((markers[tok.id] as { node: Node }).node)
        break
      case 'open':
        middle.push((markers[tok.id] as { open: Node }).open)
        break
      case 'close':
        middle.push((markers[tok.id] as { close: Node }).close)
        break
    }
  }
  flush()
  return { ok: true, cue: { ...cue, nodes: [...head, ...middle, ...tail] } }
}

/**
 * Texto vertical: um caractere por linha e uma linha vazia entre palavras. Aqui o espaço nas
 * bordas é aparado, porque viraria linhas vazias soltas no letreiro.
 */
function verticalNodes(translated: string, br: Node): Node[] {
  const lines = graphemes(translated.replace(/\s+/g, ' ').trim()).map((g) => (g === ' ' ? '' : g))
  const out: Node[] = []
  lines.forEach((line, i) => {
    if (i > 0) out.push(br)
    if (line) out.push(text(line))
  })
  return out
}

const LEADING_LETTER = /^\p{L}/u

/** Grafemas do segmento e o índice UTF-16 em que cada um começa (mais o fim, `value.length`). */
interface GraphemeMap {
  readonly parts: readonly string[]
  readonly indexAt: ReadonlyMap<number, number>
}

function graphemeMap(value: string): GraphemeMap {
  const parts = graphemes(value)
  const indexAt = new Map<number, number>()
  let offset = 0
  parts.forEach((part, i) => {
    indexAt.set(offset, i)
    offset += part.length
  })
  indexAt.set(offset, parts.length)
  return { parts, indexAt }
}

/**
 * Fronteira `p` de grafema com letra dos dois lados: o override fica dentro da palavra. A letra
 * de cada lado é o caractere-base do grafema vizinho (NFD: `e` + acento; par substituto: CJK Ext B).
 */
function insideWord({ parts, indexAt }: GraphemeMap, p: number): boolean {
  const i = indexAt.get(p)
  if (i === undefined || i === 0 || i === parts.length) return false
  return LEADING_LETTER.test(parts[i - 1]) && LEADING_LETTER.test(parts[i])
}

/**
 * Posição para o override intra-palavra: a mesma fração do segmento traduzido, ajustada para a
 * fronteira de grafema entre letras mais próxima a partir de `min` (mantém a ordem original).
 * Sem nenhuma, fica na fronteira de grafema mais próxima da posição proporcional, nunca no meio
 * de um par substituto ou de uma marca combinante. `min` já é uma fronteira (0 ou um `at` anterior).
 */
function placeInline(s: string, map: GraphemeMap, ratio: number, min: number): number {
  const target = Math.min(s.length, Math.max(min, Math.round(ratio * s.length)))
  let nearest = -1
  for (let d = 0; d <= s.length; d++) {
    if (insideWord(map, target + d)) return target + d
    if (target - d >= min && insideWord(map, target - d)) return target - d
    if (nearest < 0) {
      if (map.indexAt.has(target + d)) nearest = target + d
      else if (target - d >= min && map.indexAt.has(target - d)) nearest = target - d
    }
  }
  return nearest < 0 ? s.length : nearest
}

/** Texto do segmento com os overrides intra-palavra dele reinseridos; nunca perde um override. */
function withInlineTags(value: string, inline: readonly InlineTag[], segment: number): Node[] {
  const tags = inline.filter((t) => t.segment === segment)
  if (tags.length === 0) return value ? [text(value)] : []
  const map = graphemeMap(value) // só aqui: sem overrides intra-palavra o Segmenter nem roda
  const out: Node[] = []
  let cursor = 0
  for (const tag of tags) {
    const at = placeInline(value, map, tag.ratio, cursor)
    if (at > cursor) out.push(text(value.slice(cursor, at)))
    out.push(tag.node)
    cursor = at
  }
  if (cursor < value.length) out.push(text(value.slice(cursor)))
  return out
}
