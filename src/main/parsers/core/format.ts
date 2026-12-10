import type { AppliedFix } from './diagnostics'
import type { DocumentMeta, FormatId, Node, SubtitleDocument } from './types'

/** Tokenizes a cue's text into Text/Tag/LineBreak nodes per format rules. */
export type InlineLexer = (text: string) => Node[]

export interface RepairOptions {
  /** How to handle unparsed blocks: keep verbatim (default) or drop. */
  unparsed?: 'keep' | 'drop'
}

export interface RepairResult {
  text: string
  applied: AppliedFix[]
}

/** Format contract: the parser only disassembles and reassembles text. */
export interface SubtitleFormat<F = unknown> {
  readonly id: FormatId
  /** Used by segmentation to detect LLM-invented tags without format-specific knowledge. */
  readonly lexInline: InlineLexer
  /**
   * Never throws on malformed content; only throws `SubtitleParseError` on empty input or no valid cues.
   * `meta` comes from `decodeSubtitle`; if omitted, it is derived from `text` (UTF-8, no BOM).
   */
  parse(text: string, meta?: DocumentMeta): SubtitleDocument<F>
  /** Lossless: `serialize(parse(s)) === s`. */
  serialize(doc: SubtitleDocument<F>): string
  /** Applies only `fix: 'auto'` repairs and returns what changed. */
  serializeRepaired(doc: SubtitleDocument<F>, options?: RepairOptions): RepairResult
}

export class SubtitleParseError extends Error {
  constructor(
    readonly code: 'EMPTY_INPUT' | 'NO_VALID_CUES',
    message: string
  ) {
    super(message)
    this.name = 'SubtitleParseError'
  }
}
