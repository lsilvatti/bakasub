import { countWords } from '../memory/context-hash'
import { normalizeForHash, tokenizePayload } from '../parsers'

/**
 * Problemas de conteúdo que o validador de marcadores não vê. São "suaves": pedem reparo, mas na
 * última tentativa a linha é aceita com aviso (citação mantida no original, frases que coincidem
 * de verdade) em vez de falhar.
 */
export type GuardIssue =
  /** Mesma tradução de outra linha com fonte diferente (`id` = a outra linha). */
  | { readonly code: 'DUPLICATE_TRANSLATION'; readonly id: number }
  /** A resposta trouxe falas iguais para linhas diferentes: as demais podem estar deslocadas. */
  | { readonly code: 'MISALIGNED_ANSWER' }
  /** Devolvida sem tradução (idiomas diferentes). */
  | { readonly code: 'UNTRANSLATED_ECHO' }
  /** Tamanho fora de proporção com a fonte: pedaço de outra fala, ou fala cortada. */
  | { readonly code: 'LENGTH_RATIO'; readonly direction: 'long' | 'short' }

export type GuardIssueCode = GuardIssue['code']

export interface GuardLine {
  readonly cueId: number
  /** Texto puro normalizado da fonte (`HashedUnit.plain`). */
  readonly plain: string
  /** Tradução com marcadores (já aprovada pelo validador). */
  readonly translated: string
}

export interface GuardOptions {
  readonly sourceLang?: string
  readonly targetLang: string
}

/** Fonte "longa" para a duplicação: mais de 3 palavras ou mais de 20 caracteres. */
const DUP_MIN_WORDS = 3
const DUP_MIN_CHARS = 20
/** Eco e razão de tamanho só valem para falas com pelo menos isto (comprimento ponderado). */
export const LONG_LINE_CHARS = 40
export const MAX_LENGTH_RATIO = 4
export const MIN_LENGTH_RATIO = 0.2
/**
 * Peso de um caractere CJK (Han, kana, hangul, largura total) no comprimento: um ideograma
 * carrega o que 2 a 3 letras latinas carregam. Sem isso, CJK -> PT passaria de 4× e PT -> CJK
 * ficaria perto de 0,2× em traduções corretas.
 */
export const CJK_WEIGHT = 2.5
const CJK =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/u
const PUNCT_OR_SYMBOL = /[\p{P}\p{S}]/gu
const UNKNOWN_LANGS = new Set(['und', 'mul', 'zxx', 'mis', 'root'])

/** Idioma principal (`eng` / `en-US` -> `en`); `null` quando ausente, inválido ou indeterminado. */
export function primaryLanguage(tag: string | undefined): string | null {
  if (!tag) return null
  try {
    const lang = new Intl.Locale(tag).language
    return UNKNOWN_LANGS.has(lang) ? null : lang
  } catch {
    return null
  }
}

/** Eco e razão de tamanho só fazem sentido com os dois idiomas conhecidos e diferentes. */
export function languagesDiffer(opts: GuardOptions): boolean {
  const src = primaryLanguage(opts.sourceLang)
  const dst = primaryLanguage(opts.targetLang)
  return src !== null && dst !== null && src !== dst
}

/** Só o texto da tradução: marcadores somem e `<br/>` vira espaço. */
export function translationText(translated: string): string {
  const parts: string[] = []
  for (const tok of tokenizePayload(translated))
    if (tok.t === 'text') parts.push(tok.value)
    else if (tok.t === 'br') parts.push(' ')
  return normalizeForHash(parts.join(''))
}

/** Chave de comparação: sem caixa, pontuação e símbolos, espaços colapsados. */
function compareKey(text: string): string {
  return normalizeForHash(text.toLocaleLowerCase().replace(PUNCT_OR_SYMBOL, ' '))
}

/** Comprimento com CJK ponderado (`CJK_WEIGHT`), espaços colapsados. */
export function weightedLength(text: string): number {
  let n = 0
  for (const ch of normalizeForHash(text)) n += CJK.test(ch) ? CJK_WEIGHT : 1
  return n
}

function longSource(plain: string, lang: string | undefined): boolean {
  return [...plain].length > DUP_MIN_CHARS || countWords(plain, lang) > DUP_MIN_WORDS
}

/**
 * Checagem determinística de um lote de traduções já aprovadas pelo validador de marcadores.
 *
 * - Duplicação em bloco: 2+ linhas com fontes distintas e longas e a mesma tradução normalizada.
 *   Indica deslocamento (shift ±1) ou repetição; como o início do deslocamento é desconhecido,
 *   TODAS as linhas de `round` ficam retidas (as não duplicadas com `MISALIGNED_ANSWER`).
 *   `accepted` são linhas já aceitas do mesmo chunk: entram na comparação, mas nunca são marcadas.
 * - Eco verbatim e razão de tamanho (> 4× ou < 0,2×, CJK ponderado), só em falas longas
 *   (`LONG_LINE_CHARS`) e com idiomas de origem e destino conhecidos e diferentes.
 *
 * Devolve só as linhas com problema.
 */
export function inspectChunk(
  round: readonly GuardLine[],
  accepted: readonly GuardLine[],
  opts: GuardOptions
): Map<number, GuardIssue[]> {
  const out = new Map<number, GuardIssue[]>()
  const add = (cueId: number, issue: GuardIssue): void => {
    const list = out.get(cueId)
    if (list) list.push(issue)
    else out.set(cueId, [issue])
  }

  // Duplicação: agrupa por tradução normalizada as linhas de fonte longa.
  const byTranslation = new Map<string, { line: GuardLine; inRound: boolean; source: string }[]>()
  const consider = (line: GuardLine, inRound: boolean): void => {
    if (!longSource(line.plain, opts.sourceLang)) return
    const key = compareKey(translationText(line.translated))
    if (!key) return
    const group = byTranslation.get(key) ?? []
    group.push({ line, inRound, source: compareKey(line.plain) })
    byTranslation.set(key, group)
  }
  for (const l of accepted) consider(l, false)
  for (const l of round) consider(l, true)

  let duplicated = false
  for (const group of byTranslation.values()) {
    if (new Set(group.map((g) => g.source)).size < 2) continue
    for (const g of group) {
      if (!g.inRound) continue
      // A primeira outra linha com fonte diferente: referência para o prompt de reparo.
      const other = group.find((o) => o.source !== g.source)!
      add(g.line.cueId, { code: 'DUPLICATE_TRANSLATION', id: other.line.cueId })
      duplicated = true
    }
  }
  if (duplicated)
    for (const l of round) if (!out.has(l.cueId)) add(l.cueId, { code: 'MISALIGNED_ANSWER' })

  if (!languagesDiffer(opts)) return out
  for (const l of round) {
    const sourceLen = weightedLength(l.plain)
    if (sourceLen < LONG_LINE_CHARS) continue
    const text = translationText(l.translated)
    if (compareKey(text) === compareKey(l.plain)) {
      add(l.cueId, { code: 'UNTRANSLATED_ECHO' })
      continue
    }
    const ratio = weightedLength(text) / sourceLen
    if (ratio > MAX_LENGTH_RATIO) add(l.cueId, { code: 'LENGTH_RATIO', direction: 'long' })
    else if (ratio < MIN_LENGTH_RATIO) add(l.cueId, { code: 'LENGTH_RATIO', direction: 'short' })
  }
  return out
}
