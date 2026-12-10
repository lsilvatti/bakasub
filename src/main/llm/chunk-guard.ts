import { countWords } from '../memory/context-hash'
import { normalizeForHash, tokenizePayload } from '../parsers'

/**
 * Soft content issues not caught by the marker validator. They trigger repair retries, but on
 * the final attempt the line is accepted with a warning (e.g. intentional quotes or identical
 * phrasing) instead of failing.
 */
export type GuardIssue =
  /** Identical translation for a different source line (`id` is the conflicting cue). */
  | { readonly code: 'DUPLICATE_TRANSLATION'; readonly id: number }
  /** Companion lines held when duplicates suggest a shift in the response. */
  | { readonly code: 'MISALIGNED_ANSWER' }
  /** Returned verbatim without translation across different languages. */
  | { readonly code: 'UNTRANSLATED_ECHO' }
  /** Length out of proportion to source (likely truncated or merged with another cue). */
  | { readonly code: 'LENGTH_RATIO'; readonly direction: 'long' | 'short' }

export type GuardIssueCode = GuardIssue['code']

export interface GuardLine {
  readonly cueId: number
  /** Normalized plain source text (`HashedUnit.plain`). */
  readonly plain: string
  /** Marker-validated translated payload. */
  readonly translated: string
}

export interface GuardOptions {
  readonly sourceLang?: string
  readonly targetLang: string
}

/** Threshold for treating a source line as long enough for duplicate detection. */
const DUP_MIN_WORDS = 3
const DUP_MIN_CHARS = 20
/** Minimum weighted length for echo and length-ratio checks. */
export const LONG_LINE_CHARS = 40
export const MAX_LENGTH_RATIO = 4
export const MIN_LENGTH_RATIO = 0.2
/**
 * Weight per CJK character (Han, kana, hangul, fullwidth): one ideograph carries roughly 2-3
 * Latin letters. Without this, valid CJK<->Latin translations would trip the length-ratio bounds.
 */
export const CJK_WEIGHT = 2.5
const CJK =
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\u3000-\u303f\uff00-\uffef]/u
const PUNCT_OR_SYMBOL = /[\p{P}\p{S}]/gu
const UNKNOWN_LANGS = new Set(['und', 'mul', 'zxx', 'mis', 'root'])

/** Extracts the primary language subtag (`eng` / `en-US` -> `en`), or `null` if unknown/invalid. */
export function primaryLanguage(tag: string | undefined): string | null {
  if (!tag) return null
  try {
    const lang = new Intl.Locale(tag).language
    return UNKNOWN_LANGS.has(lang) ? null : lang
  } catch {
    return null
  }
}

/** Returns true only when both source and target languages are known and distinct. */
export function languagesDiffer(opts: GuardOptions): boolean {
  const src = primaryLanguage(opts.sourceLang)
  const dst = primaryLanguage(opts.targetLang)
  return src !== null && dst !== null && src !== dst
}

/** Extracts plain text from a translated payload, stripping markers and turning `<br/>` into spaces. */
export function translationText(translated: string): string {
  const parts: string[] = []
  for (const tok of tokenizePayload(translated))
    if (tok.t === 'text') parts.push(tok.value)
    else if (tok.t === 'br') parts.push(' ')
  return normalizeForHash(parts.join(''))
}

/** Normalized comparison key: lowercased, stripped of punctuation/symbols, collapsed whitespace. */
function compareKey(text: string): string {
  return normalizeForHash(text.toLocaleLowerCase().replace(PUNCT_OR_SYMBOL, ' '))
}

/** Weighted character length using `CJK_WEIGHT` on collapsed whitespace. */
export function weightedLength(text: string): number {
  let n = 0
  for (const ch of normalizeForHash(text)) n += CJK.test(ch) ? CJK_WEIGHT : 1
  return n
}

function longSource(plain: string, lang: string | undefined): boolean {
  return [...plain].length > DUP_MIN_CHARS || countWords(plain, lang) > DUP_MIN_WORDS
}

/**
 * Deterministic content checks on a round of marker-validated translations.
 *
 * - Block duplication: 2+ distinct long sources sharing the same normalized translation suggest
 *   an off-by-one shift; because the shift boundary is unknown, all lines in `round` are held
 *   (non-duplicates as `MISALIGNED_ANSWER`). Previously `accepted` lines participate in the
 *   comparison but are never flagged.
 * - Verbatim echo and weighted length ratio (> 4x or < 0.2x) on long lines when source and
 *   target languages are known and differ.
 *
 * Returns only flagged cue IDs.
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
      // Reference the first conflicting cue with a different source for the repair prompt.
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
