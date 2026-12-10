/**
 * Lossless data for an ASS/SSA `Dialogue:` event, opaque to format-independent layers.
 * `Style` and `Name` live on `Cue.style`/`Cue.actor`; `Text` lives in `Cue.nodes`.
 * The fields below are trimmed (empty string when the column does not exist).
 */
export interface AssCueData {
  /**
   * Raw line from the start of `Dialogue:` through the comma preceding `Text`, verbatim
   * (exact serialization is `prefix + text`).
   */
  readonly prefix: string
  /** `Layer` column (ASS) or `Marked` column (SSA, e.g. "Marked=0"). */
  readonly layer: string
  readonly marginL: string
  readonly marginR: string
  readonly marginV: string
  readonly effect: string
}
