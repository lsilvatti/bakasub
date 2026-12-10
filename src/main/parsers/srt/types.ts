/** Lossless SRT cue metadata, opaque to format-agnostic layers. */
export interface SrtCueData {
  /** Index line as written (without EOL) and its trailing EOL; `null` when absent. */
  readonly index: { readonly raw: string; readonly eol: string } | null
  /** Full timing line as written (without EOL). */
  readonly timingRaw: string
  /** EOL between the timing line and cue text ('' when the cue has no text). */
  readonly timingEol: string
  /** Trailing content after the end timecode (coordinates like "X1:..." or spaces). */
  readonly extras: string
}
