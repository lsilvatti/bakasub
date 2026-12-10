import type { Node, SubtitleDocument } from '../core/types'

export interface CleanupOptions {
  /** Hearing-impaired elements: delimited spans, speaker labels, and (unless `keepLyrics`) lyrics. */
  readonly hearingImpaired: boolean
  /** Only effective when `hearingImpaired` is enabled. */
  readonly keepLyrics: boolean
  readonly removeTags: boolean
  readonly removeEmoji: boolean
}

export interface CleanupReport {
  readonly removedCues: number
  readonly changedCues: number
}

export interface CleanupResult<F> {
  readonly doc: SubtitleDocument<F>
  readonly report: CleanupReport
}

/** Metadata collected by rules while cleaning a cue. */
export interface CueFindings {
  /** Speaker labels stripped from lines that remain in the cue. */
  readonly speakers: string[]
  /** True when another speaker is present in the cue, so a stripped label does not apply to all of it. */
  severalPeople: boolean
}

/**
 * A cleanup pass over a cue's nodes. May drop or replace text and tag nodes, but must never remove
 * line breaks; the engine tidies modified lines.
 */
export interface CleanupRule {
  /**
   * `true` when the rule strips content (emoji, hearing-impaired): a cue left without letters or
   * digits is removed. Stripping formatting alone never drops a cue with visible text.
   */
  readonly removesContent: boolean
  /** Predicate that preserves a cue even without letters or digits (e.g. notes when keeping lyrics). */
  readonly spares?: (text: string) => boolean
  /** Must return the original array reference when unchanged (the engine detects changes by identity). */
  apply(nodes: readonly Node[], findings: CueFindings): readonly Node[]
}

export interface CleanupDialect {
  readonly tagRule: CleanupRule
  /** Re-parses cue nodes after a pass, since remaining text may form new tags or timing lines. */
  normalize(nodes: readonly Node[]): readonly Node[]
}
