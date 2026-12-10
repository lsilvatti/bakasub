import { createHash } from 'node:crypto'
import {
  classify,
  cuePlainText,
  normalizeForHash,
  speakerOf,
  type Cue,
  type SubtitleDocument,
  type TranslationUnit
} from '../parsers'

/** Bump when normalization or hash composition changes to invalidate older entries. */
export const CONTEXT_HASH_VERSION = 'v2'
/** Sentences up to this word count include the previous line in their hash. */
export const SHORT_SENTENCE_WORDS = 3

export interface ContextHashOptions {
  /** Source language (BCP-47) for `Intl.Segmenter`; defaults to the ICU locale when omitted. */
  sourceLang?: string
}

export interface HashedUnit {
  readonly cueId: number
  readonly hash: string
  /** Translation unit (payload + skeleton) already produced by `classify`. */
  readonly unit: TranslationUnit
  /** `true` when the previous line was included in the hash. */
  readonly contextUsed: boolean
  /** Position in the translatable timeline (`start.ms`, ties broken by document order). */
  readonly timeIndex: number
  /** Cue bounds (ms), used to split the file into lanes on gaps between lines. */
  readonly startMs: number
  readonly endMs: number
  /** Normalized plain text of the cue (used as LLM context and previous-line hash input). */
  readonly plain: string
  /** Speaker (`Cue.actor` excluding generic values; see `speakerOf`). Included in prompt and hash. */
  readonly speaker?: string
}

const segmenters = new Map<string, Intl.Segmenter>()

function segmenterFor(lang: string | undefined): Intl.Segmenter {
  let locale: string | undefined
  try {
    locale = lang ? Intl.getCanonicalLocales(lang)[0] : undefined
  } catch {
    locale = undefined
  }
  const key = locale ?? ''
  let seg = segmenters.get(key)
  if (!seg) {
    seg = new Intl.Segmenter(locale, { granularity: 'word' })
    segmenters.set(key, seg)
  }
  return seg
}

/** Counts words via ICU (`isWordLike`): ignores punctuation and segments CJK by dictionary. */
export function countWords(text: string, lang?: string): number {
  let n = 0
  for (const s of segmenterFor(lang).segment(text)) if (s.isWordLike) n++
  return n
}

function sha256(s: string): string {
  return createHash('sha256').update(s, 'utf8').digest('hex')
}

/**
 * Computes Job Memory context hashes for each translatable cue, in document order.
 *
 * Without speaker: `sha256("v2\0" + prev + "\0" + payload)`.
 * With speaker: `sha256("v2\x01" + speaker + "\0" + prev + "\0" + payload)`.
 *
 * `payload` is normalized (text + marker structure, excluding raw tags); `prev` is the normalized
 * plain text of the preceding translatable cue by `start.ms` (ties broken by document order),
 * included only when the current cue has at most `SHORT_SENTENCE_WORDS` words; `speaker` is
 * `speakerOf(cue.actor)` (stripped of generics and control chars, so `\x01` and `\0` delimit it
 * unambiguously). The same line spoken by different characters yields distinct entries.
 * Non-translatable cues (drawings, karaoke, non-letter cues, etc.) are neither hashed nor used as context.
 */
export function computeContextHashes(
  doc: SubtitleDocument<unknown>,
  options: ContextHashOptions = {}
): HashedUnit[] {
  const translatable: { cue: Cue<unknown>; unit: TranslationUnit; order: number }[] = []
  doc.items.forEach((item, order) => {
    if (item.kind !== 'cue') return
    const c = classify(item)
    if (c.status === 'translatable') translatable.push({ cue: item, unit: c.unit, order })
  })

  const byTime = [...translatable].sort(
    (a, b) => a.cue.start.ms - b.cue.start.ms || a.order - b.order
  )

  const out = new Map<number, HashedUnit>()
  let prev = ''
  for (const [timeIndex, { cue, unit }] of byTime.entries()) {
    const plain = normalizeForHash(cuePlainText(cue))
    const speaker = speakerOf(cue.actor)
    const contextUsed = countWords(plain, options.sourceLang) <= SHORT_SENTENCE_WORDS
    const head = speaker ? `${CONTEXT_HASH_VERSION}\x01${speaker}` : CONTEXT_HASH_VERSION
    const hash = sha256(`${head}\0${contextUsed ? prev : ''}\0${normalizeForHash(unit.payload)}`)
    out.set(cue.id, {
      cueId: cue.id,
      hash,
      unit,
      contextUsed,
      timeIndex,
      startMs: cue.start.ms,
      endMs: cue.end.ms,
      plain,
      ...(speaker ? { speaker } : {})
    })
    prev = plain
  }
  return translatable.map(({ cue }) => out.get(cue.id)!)
}
