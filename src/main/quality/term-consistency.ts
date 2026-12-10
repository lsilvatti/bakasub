import type {
  GlossaryDeviation,
  GlossaryEntry,
  TermConsistencyReport,
  TermOccurrence,
  TermVariant,
  TermVariation
} from '../../shared/ipc-contract'
import { cuePlainText, normalizeForHash, type Cue, type SubtitleDocument } from '../parsers'

/**
 * Local, deterministic term consistency pass (no LLM).
 *
 * 1. Candidates: source words capitalized in >= `minCues` cues, appearing at least once
 *    mid-sentence (filters out sentence-initial words like "What", "Hey") and rarely in
 *    lowercase (filters out common words). Captures proper nouns, nicknames, and world terms.
 * 2. Variants per candidate across cues where it appears:
 *    - "kept": the source term itself appears in the translation;
 *    - associated: greedily selects from uncovered cues the translation word most strongly
 *      associated with the term via Dice coefficient across the whole file. Common words
 *      ("de", "que") have high document frequency and low Dice; true renderings concentrate
 *      in the term's cues.
 * 3. Reports only terms with >= 2 variants.
 *
 * Linear in text size; step 2 only scans each candidate's cues.
 * Limitations: requires a cased source script (Latin, Cyrillic, Greek), and a variant must
 * appear in >= 2 cues to avoid noise.
 */

export interface TermConsistencyOptions {
  /** Minimum cues containing the capitalized term. */
  readonly minCues?: number
  /** Maximum variants reported per term (including kept). */
  readonly maxVariants?: number
  /** Maximum terms included in the report. */
  readonly maxTerms?: number
  /** Preset glossary used to flag terms that already have a pinned target. */
  readonly glossary?: readonly GlossaryEntry[]
  /** Cue IDs to skip (e.g. untranslated lines). */
  readonly skipCueIds?: ReadonlySet<number>
}

export const TERM_CONSISTENCY_DEFAULTS = { minCues: 3, maxVariants: 4, maxTerms: 50 } as const

/** Maximum lowercase occurrence ratio for a word to still qualify as a term. */
const MAX_LOWER_RATIO = 0.25
/** Minimum cues and Dice score required for an associated variant. */
const MIN_VARIANT_CUES = 2
const MIN_DICE = 0.3
const MAX_EXAMPLES = 3
const MAX_EXCERPT = 120

/** Pronouns and interjections that English always capitalizes. */
const STOPWORDS = new Set(['i', "i'm", "i'll", "i've", "i'd", 'ok', 'okay'])

const WORD = /[\p{L}\p{N}](?:[\p{L}\p{N}'’-]*[\p{L}\p{N}])?/gu
const UPPER_START = /^\p{Lu}/u
const HAS_LOWER = /\p{Ll}/u
const POSSESSIVE = /['’]s$/iu
/** Leading punctuation/whitespace allowed between a sentence boundary and the next word. */
const OPENERS = new Set([
  ' ',
  '\t',
  '"',
  "'",
  '“',
  '‘',
  '«',
  '(',
  '[',
  '-',
  '–',
  '—',
  '¿',
  '¡',
  '♪'
])
const SENTENCE_END = new Set(['.', '!', '?', '…', ':'])

interface Analyzed {
  readonly cue: Cue<unknown>
  readonly source: string
  readonly translation: string
  /** Lowercased source words, used to exclude words already present in the source. */
  readonly sourceWords: ReadonlySet<string>
  /** Lowercased target words, including both full hyphenated forms and their parts. */
  readonly targetWords: ReadonlySet<string>
}

interface TermStats {
  readonly cues: Set<number>
  mid: number
  cap: number
  lower: number
  readonly surfaces: Map<string, number>
}

export function analyzeTermConsistency(
  source: SubtitleDocument<unknown>,
  translated: SubtitleDocument<unknown>,
  preset: { id: string; name: string },
  options: TermConsistencyOptions = {}
): TermConsistencyReport {
  const minCues = options.minCues ?? TERM_CONSISTENCY_DEFAULTS.minCues
  const maxVariants = options.maxVariants ?? TERM_CONSISTENCY_DEFAULTS.maxVariants
  const maxTerms = options.maxTerms ?? TERM_CONSISTENCY_DEFAULTS.maxTerms

  const targetById = new Map<number, Cue<unknown>>()
  for (const item of translated.items) if (item.kind === 'cue') targetById.set(item.id, item)

  const analyzed = new Map<number, Analyzed>()
  const stats = new Map<string, TermStats>()
  /** Document frequency: number of translated cues containing each word. */
  const df = new Map<string, number>()
  /** Observed target casings per word (mid-sentence weighted higher) to pick the display form. */
  const targetSurfaces = new Map<string, Map<string, number>>()

  for (const item of source.items) {
    if (item.kind !== 'cue' || options.skipCueIds?.has(item.id)) continue
    const target = targetById.get(item.id)
    if (!target) continue
    const src = cuePlainText(item)
    const tgt = cuePlainText(target)
    // Identical to source: untranslatable (karaoke, signs) or failed; carries no translation signal.
    if (normalizeForHash(src) === normalizeForHash(tgt)) continue

    const sourceWords = new Set<string>()
    // All-caps line (e.g. signs): casing cannot distinguish proper nouns.
    const casedLine = HAS_LOWER.test(src)
    for (const m of src.matchAll(WORD)) {
      const word = m[0].replace(POSSESSIVE, '')
      const key = word.toLowerCase()
      sourceWords.add(key)
      if (!casedLine || key.length < 2 || STOPWORDS.has(key) || !/\p{L}/u.test(key)) continue
      const s = stats.get(key) ?? newStats()
      stats.set(key, s)
      if (UPPER_START.test(word)) {
        s.cap++
        s.cues.add(item.id)
        s.surfaces.set(word, (s.surfaces.get(word) ?? 0) + 1)
        if (!sentenceStart(src, m.index)) s.mid++
      } else s.lower++
    }

    const targetWords = new Set<string>()
    for (const m of tgt.matchAll(WORD)) {
      const key = m[0].toLowerCase()
      const parts = key.includes('-') ? [key, ...key.split('-')] : [key]
      for (const p of parts) targetWords.add(p)
      // Sentence-initial occurrences only break ties; prefer mid-sentence casing ("mano", not "Mano").
      const weight = sentenceStart(tgt, m.index) ? 1 : 1000
      const surfaces = targetSurfaces.get(key) ?? new Map<string, number>()
      targetSurfaces.set(key, surfaces)
      surfaces.set(m[0], (surfaces.get(m[0]) ?? 0) + weight)
    }
    for (const w of targetWords) df.set(w, (df.get(w) ?? 0) + 1)
    analyzed.set(item.id, { cue: item, source: src, translation: tgt, sourceWords, targetWords })
  }

  const candidates = [...stats.entries()].filter(
    ([, s]) => s.cues.size >= minCues && s.mid > 0 && s.lower <= MAX_LOWER_RATIO * (s.cap + s.lower)
  )

  const glossary = new Map(
    (options.glossary ?? []).flatMap((e) =>
      e.target ? [[e.source.trim().toLowerCase(), e.target] as const] : []
    )
  )

  const terms: TermVariation[] = []
  for (const [key, s] of candidates) {
    const cues = [...s.cues].map((id) => analyzed.get(id)!)
    const renderings = findRenderings(key, cues, df, maxVariants)
    if (renderings.length < 2) continue

    let unmatched = 0
    const byRendering = new Map<string, Analyzed[]>(renderings.map((r) => [r, []]))
    for (const a of cues) {
      let matched = false
      for (const r of renderings)
        if (containsFamily(a.targetWords, r)) {
          byRendering.get(r)!.push(a)
          matched = true
        }
      if (!matched) unmatched++
    }
    const variants: TermVariant[] = renderings
      .map((r) => {
        const list = byRendering.get(r)!
        return {
          text: mostFrequent(targetSurfaces.get(r)) ?? r,
          cues: list.length,
          kept: r === key,
          examples: list.slice(0, MAX_EXAMPLES).map(occurrence)
        }
      })
      .sort((a, b) => b.cues - a.cues || Number(b.kept) - Number(a.kept))
    const glossaryTarget = glossary.get(key)
    terms.push({
      term: mostFrequent(s.surfaces) ?? key,
      cues: cues.length,
      variants,
      unmatched,
      ...(glossaryTarget ? { glossaryTarget } : {})
    })
  }

  terms.sort((a, b) => b.cues - a.cues || a.term.localeCompare(b.term))
  const glossaryDeviations = auditGlossary(options.glossary ?? [], [...analyzed.values()])
  return {
    analyzedCues: analyzed.size,
    candidates: candidates.length,
    terms: terms.slice(0, maxTerms),
    preset: { id: preset.id, name: preset.name },
    ...(glossaryDeviations.length ? { glossaryDeviations } : {})
  }
}

const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u
const MAX_GLOSSARY_DEVIATIONS = 50

const fold = (s: string): string => s.normalize('NFC').toLowerCase()
const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Matches a source term in a cue: substring for CJK (no spaces), whole-word boundary otherwise. */
function sourceMatcher(term: string): (text: string) => boolean {
  const t = fold(term.trim()).replace(/\s+/gu, ' ')
  if (CJK.test(t)) return (text) => fold(text).includes(t)
  const re = new RegExp(
    `(?<![\\p{L}\\p{N}])${escapeRegExp(t).replace(/ /g, '\\s+')}(?![\\p{L}\\p{N}])`,
    'u'
  )
  return (text) => re.test(fold(text))
}

/**
 * Informational glossary audit: for each entry with a target, finds cues where the source
 * term appears (including multi-word, lowercase, or CJK) but the target is missing from
 * the translation. Target matching uses substring to tolerate inflections ("mano" in "manos").
 */
function auditGlossary(
  glossary: readonly GlossaryEntry[],
  cues: readonly Analyzed[]
): GlossaryDeviation[] {
  const out: GlossaryDeviation[] = []
  const seen = new Set<string>()
  for (const entry of glossary) {
    const source = entry.source.trim()
    const target = entry.target?.trim()
    if (!source || !target) continue
    const id = `${fold(source)}\u0000${fold(target)}`
    if (seen.has(id)) continue
    seen.add(id)
    const hasSource = sourceMatcher(source)
    const foldedTarget = fold(target)
    let total = 0
    const missing: Analyzed[] = []
    for (const a of cues) {
      if (!hasSource(a.source)) continue
      total++
      if (!fold(a.translation).includes(foldedTarget)) missing.push(a)
    }
    if (!missing.length) continue
    out.push({
      source,
      target,
      cues: total,
      deviations: missing.length,
      examples: missing.slice(0, MAX_EXAMPLES).map(occurrence)
    })
  }
  out.sort((a, b) => b.deviations - a.deviations || a.source.localeCompare(b.source))
  return out.slice(0, MAX_GLOSSARY_DEVIATIONS)
}

/** Collects the kept rendering (if present) plus greedy Dice-scored variants on uncovered cues. */
function findRenderings(
  key: string,
  cues: readonly Analyzed[],
  df: ReadonlyMap<string, number>,
  maxVariants: number
): string[] {
  const renderings: string[] = []
  let uncovered = cues
  const cover = (r: string): void => {
    renderings.push(r)
    uncovered = uncovered.filter((a) => !containsFamily(a.targetWords, r))
  }
  if (cues.some((a) => containsFamily(a.targetWords, key))) cover(key)

  while (renderings.length < maxVariants && uncovered.length >= MIN_VARIANT_CUES) {
    const counts = new Map<string, number>()
    for (const a of uncovered)
      for (const w of a.targetWords) {
        if (w.length < 2 || a.sourceWords.has(w) || !/\p{L}/u.test(w)) continue
        counts.set(w, (counts.get(w) ?? 0) + 1)
      }
    let best: { word: string; score: number; count: number } | null = null
    for (const [word, count] of counts) {
      if (count < MIN_VARIANT_CUES) continue
      if (renderings.some((r) => sameFamily(r, word))) continue
      const score = (2 * count) / (uncovered.length + (df.get(word) ?? count))
      if (score < MIN_DICE) continue
      if (
        !best ||
        score > best.score ||
        (score === best.score && (count > best.count || (count === best.count && word < best.word)))
      )
        best = { word, score, count }
    }
    if (!best) break
    cover(best.word)
  }
  return renderings
}

/** Accepted inflection suffixes (plural/gender): "mano"/"manos", "Bro"/"Bros", "amigo"/"amiga". */
const INFLECTION = /^(?:s|es|a|as|o|os)$/u
const MIN_FAMILY_LENGTH = 4

/**
 * Checks whether two words are the same or short inflections of each other.
 * Requires a stem of >= 4 chars and a restricted suffix to avoid merging distinct words
 * ("rei"/"reino", "sol"/"solo").
 */
function sameFamily(a: string, b: string): boolean {
  if (a === b) return true
  const [short, long] = a.length <= b.length ? [a, b] : [b, a]
  return (
    short.length >= MIN_FAMILY_LENGTH &&
    long.startsWith(short) &&
    INFLECTION.test(long.slice(short.length))
  )
}

function containsFamily(words: ReadonlySet<string>, r: string): boolean {
  if (words.has(r)) return true
  for (const w of words) if (sameFamily(r, w)) return true
  return false
}

/** True if `index` is at text start or immediately after sentence-ending punctuation (ignoring openers). */
function sentenceStart(text: string, index: number): boolean {
  let i = index - 1
  while (i >= 0 && OPENERS.has(text[i])) i--
  return i < 0 || SENTENCE_END.has(text[i])
}

function newStats(): TermStats {
  return { cues: new Set(), mid: 0, cap: 0, lower: 0, surfaces: new Map() }
}

function mostFrequent(m: ReadonlyMap<string, number> | undefined): string | undefined {
  let best: [string, number] | undefined
  for (const e of m ?? []) if (!best || e[1] > best[1]) best = e
  return best?.[0]
}

function occurrence(a: Analyzed): TermOccurrence {
  return {
    cueId: a.cue.id,
    line: a.cue.line,
    startMs: a.cue.start.ms,
    source: excerpt(a.source),
    translation: excerpt(a.translation)
  }
}

function excerpt(s: string): string {
  const t = s.replace(/\s+/gu, ' ').trim()
  return t.length > MAX_EXCERPT ? `${t.slice(0, MAX_EXCERPT - 1)}…` : t
}

/** Single-line job log summary: "term consistency: 2 of 14 terms vary — Bro: mano ×40, Bro ×6; …". */
export function describeVariations(r: TermConsistencyReport, max = 10): string {
  const head = `term consistency: ${r.terms.length} of ${r.candidates} recurring terms vary (${r.analyzedCues} lines compared)`
  if (!r.terms.length) return head
  const list = r.terms
    .slice(0, max)
    .map((t) => `${t.term}: ${t.variants.map((v) => `${v.text} ×${v.cues}`).join(', ')}`)
  return `${head} — ${list.join('; ')}${r.terms.length > max ? '; …' : ''}`
}

/** Single-line job log summary for glossary deviations, or `null` when none occurred. */
export function describeGlossaryDeviations(r: TermConsistencyReport, max = 10): string | null {
  const d = r.glossaryDeviations
  if (!d?.length) return null
  const list = d.slice(0, max).map((e) => `${e.source} → ${e.target}: ${e.deviations}/${e.cues}`)
  return `glossary adherence: ${d.length} entries deviate (informational) — ${list.join('; ')}${d.length > max ? '; …' : ''}`
}
