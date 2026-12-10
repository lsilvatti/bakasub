/**
 * Shared AST across all subtitle formats.
 *
 * Round-trip invariant: concatenating, in order,
 *   item.leading + <raw item content> (for all items) + document.trailing
 * reproduces the exact decoded input text. Nothing is discarded:
 *   - text between two items (previous item's EOL + blank lines) lives in the next item's `leading`;
 *   - the final line's EOL lives in `SubtitleDocument.trailing`.
 *
 * All types are immutable: `applyTranslation` returns a new Cue.
 */

import type { Diagnostic } from './diagnostics'

export type FormatId = 'srt' | 'ssa' | 'ass' | 'vtt'

export interface Timecode {
  /** Normalized value in milliseconds. */
  readonly ms: number
  /** Exact text as written in the file (e.g. "00:01:02.5"). */
  readonly raw: string
}

export interface TextNode {
  readonly type: 'text'
  /** Logical text (entities already decoded in VTT). Sent to the LLM and used for hashing. */
  readonly value: string
  /**
   * Exact text as written (e.g. `&amp;` in VTT). Set only by formats that escape text, and always
   * present on original nodes. Nodes created by translation omit `raw` so the format serializer
   * escapes `value`.
   */
  readonly raw?: string
}

export type TagKind = 'open' | 'close' | 'override'

export interface TagNode {
  readonly type: 'tag'
  /** Raw tag text, e.g. "<i>", "</font>", "{\\an8}". */
  readonly raw: string
  /** Lowercase name for HTML-like tags ("i", "font"); "" for `{...}` blocks. */
  readonly name: string
  readonly kind: TagKind
}

export interface LineBreakNode {
  readonly type: 'br'
  /** Actual file EOL: "\n", "\r\n", or "\r". */
  readonly raw: string
}

export type Node = TextNode | TagNode | LineBreakNode

/** Reason a parser could not classify an item, leaving its raw text verbatim. */
export type UnparsedReason = 'orphan-text' | 'bad-timing' | 'empty-block' | 'bad-event'

export interface Cue<F = unknown> {
  readonly kind: 'cue'
  /** 1-based ordinal among the document's cues. Used as the LLM ID (not the file's index). */
  readonly id: number
  readonly start: Timecode
  readonly end: Timecode
  readonly nodes: readonly Node[]
  /** Event style (ASS/SSA); `undefined` in formats without styles (SRT). */
  readonly style?: string
  /** Speaker/actor (ASS/SSA `Name` column); `undefined` when empty or unsupported. */
  readonly actor?: string
  /** Raw text between the previous item (or start of file) and this item. */
  readonly leading: string
  /** Format-specific lossless data (opaque to upper layers). */
  readonly format: F
  /** 1-based starting line of the cue in the file. */
  readonly line: number
  /** 1-based ending line of the cue in the file. */
  readonly endLine: number
}

export interface UnparsedBlock {
  readonly kind: 'unparsed'
  /** 0-based position among the document's items. */
  readonly blockIndex: number
  readonly raw: string
  readonly leading: string
  readonly reason: UnparsedReason
  readonly line: number
  readonly endLine: number
}

export type Item<F = unknown> = Cue<F> | UnparsedBlock

export type Eol = '\n' | '\r\n' | '\r'
export type EolStyle = Eol | 'mixed'

export interface DocumentMeta {
  /** Detected or declared encoding name (e.g. "utf-8", "windows-1252"). */
  readonly encoding: string
  /** 0..1; `null` when deterministic (BOM or strict UTF-8). */
  readonly confidence: number | null
  /** Whether the original file had a BOM (preserved on output). */
  readonly bom: boolean
  readonly eol: EolStyle
  /** Most frequent EOL (tie-break: \r\n > \n > \r). Used by the repaired serializer to normalize. */
  readonly dominantEol: Eol
}

export interface SubtitleDocument<F = unknown> {
  readonly format: FormatId
  readonly items: readonly Item<F>[]
  /** Raw text after the last item (typically the trailing EOL, or ""). */
  readonly trailing: string
  readonly meta: DocumentMeta
  readonly diagnostics: readonly Diagnostic[]
}
