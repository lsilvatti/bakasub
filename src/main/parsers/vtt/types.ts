/** Lossless WebVTT cue metadata, opaque to format-agnostic layers. */
export interface VttCueData {
  /** Identifier line (without EOL) and its trailing EOL; `null` when absent. */
  readonly identifier: { readonly raw: string; readonly eol: string } | null
  /** Full timing line as written (without EOL). */
  readonly timingRaw: string
  /** EOL between the timing line and cue text ('' when the cue has no text). */
  readonly timingEol: string
  /** Cue settings after the end timestamp, including the leading space (`' align:start'`) or ''. */
  readonly settings: string
}
