import type { Cue, Item } from '../types'
import { buildPayload, findMarkerCollision, type Skeleton } from './payload-codec'

export interface TranslationUnit {
  /** 1-based cue ordinal in the document: the key in `{ "ID": "Translation" }`. */
  readonly cueId: number
  /** Text with markers sent to the LLM. */
  readonly payload: string
  readonly skeleton: Skeleton
}

export type SkipReason =
  'SKIPPED_NO_LETTERS' | 'SKIPPED_EMPTY_BLOCK' | 'SKIPPED_DRAWING' | 'SKIPPED_FRAGMENT'
export type UntranslatedReason =
  | 'UNTRANSLATED_ORPHAN_TEXT'
  | 'UNTRANSLATED_BAD_TIMING'
  | 'UNTRANSLATED_MARKER_COLLISION'
  | 'UNTRANSLATED_KARAOKE'
  | 'UNTRANSLATED_BAD_EVENT'
  /** LLM layer: line exhausted validation retries. */
  | 'UNTRANSLATED_VALIDATION_FAILED'
  /** LLM layer: blocked by provider moderation. */
  | 'UNTRANSLATED_CONTENT_FILTERED'

export type Classification =
  | { status: 'translatable'; unit: TranslationUnit }
  | { status: 'skipped'; reason: SkipReason }
  | { status: 'untranslated'; reason: UntranslatedReason; params?: Record<string, string> }

const HAS_LETTER = /\p{L}/u
/** ASS vector drawing: `\p1`, `\p2`… (`\p0` ends drawing; `\pos` does not match). */
const DRAWING = /\\p0*[1-9]/
/** ASS karaoke: `\k`, `\K`, `\kf`, `\ko` followed by duration. */
const KARAOKE = /\\(?:kf|ko|k|K)\d/

/** Per-event animation/positioning: `\t(`, `\move`, `\org`, `\pos`. */
const ANIMATED = /\\(?:t\(|move|org)/
const POSITIONED = /\\(?:pos|move)\(/
/** Typeset karaoke fragment: 1 event per letter/syllable (up to 4 chars, no whitespace). */
const FRAGMENT_MAX_CHARS = 4

/**
 * Typeset karaoke (without `\k`): each letter/syllable is its own positioned and animated event.
 * Translating a fragment ("shii", "k") is meaningless and corrupts the effect.
 */
function isKaraokeFragment(cue: Cue<unknown>): boolean {
  const text = cue.nodes
    .filter((n) => n.type === 'text')
    .map((n) => n.value)
    .join('')
    .trim()
  if (text === '' || /\s/u.test(text) || [...text].length > FRAGMENT_MAX_CHARS) return false
  const overrides = cue.nodes.filter((n) => n.type === 'tag' && n.kind === 'override')
  const raw = overrides.map((n) => n.raw).join('')
  if ([...text].length === 1) return POSITIONED.test(raw)
  return POSITIONED.test(raw) && ANIMATED.test(raw)
}

function hasOverride(cue: Cue<unknown>, re: RegExp): boolean {
  return cue.nodes.some((n) => n.type === 'tag' && n.kind === 'override' && re.test(n.raw))
}

/**
 * Single source of truth for whether an item goes to the LLM. Both segmentation and coverage
 * reporting go through here so the report cannot diverge from the pipeline.
 */
export function classify(item: Item<unknown>): Classification {
  if (item.kind === 'unparsed') {
    switch (item.reason) {
      case 'empty-block':
        return { status: 'skipped', reason: 'SKIPPED_EMPTY_BLOCK' }
      case 'bad-timing':
        return { status: 'untranslated', reason: 'UNTRANSLATED_BAD_TIMING' }
      case 'orphan-text':
        return { status: 'untranslated', reason: 'UNTRANSLATED_ORPHAN_TEXT' }
      case 'bad-event':
        return { status: 'untranslated', reason: 'UNTRANSLATED_BAD_EVENT' }
    }
  }
  return classifyCue(item)
}

export function classifyCue(cue: Cue<unknown>): Classification {
  // Matched by tags rather than format so the core stays format-agnostic.
  if (hasOverride(cue, DRAWING)) return { status: 'skipped', reason: 'SKIPPED_DRAWING' }
  if (hasOverride(cue, KARAOKE)) return { status: 'untranslated', reason: 'UNTRANSLATED_KARAOKE' }
  if (isKaraokeFragment(cue)) return { status: 'skipped', reason: 'SKIPPED_FRAGMENT' }
  const hasLetters = cue.nodes.some((n) => n.type === 'text' && HAS_LETTER.test(n.value))
  if (!hasLetters) return { status: 'skipped', reason: 'SKIPPED_NO_LETTERS' }

  const collision = findMarkerCollision(cue.nodes)
  if (collision) {
    return {
      status: 'untranslated',
      reason: 'UNTRANSLATED_MARKER_COLLISION',
      params: { marker: collision }
    }
  }

  const { payload, skeleton } = buildPayload(cue.nodes)
  return { status: 'translatable', unit: { cueId: cue.id, payload, skeleton } }
}

/** Returns `null` when the cue should not be sent to the LLM (no letters or marker collision). */
export function toTranslationUnit(cue: Cue<unknown>): TranslationUnit | null {
  const c = classifyCue(cue)
  return c.status === 'translatable' ? c.unit : null
}
