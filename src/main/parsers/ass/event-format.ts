/** 0-based index of each known column in `[Events]` `Format:`, or -1 when absent. */
export interface EventFormat {
  readonly count: number
  readonly layer: number
  readonly start: number
  readonly end: number
  readonly style: number
  readonly name: number
  readonly marginL: number
  readonly marginR: number
  readonly marginV: number
  readonly effect: number
  readonly text: number
}

function build(columns: readonly string[]): EventFormat | null {
  const at = (...names: string[]): number => columns.findIndex((c) => names.includes(c))
  const format: EventFormat = {
    count: columns.length,
    layer: at('layer', 'marked'),
    start: at('start'),
    end: at('end'),
    style: at('style'),
    name: at('name', 'actor'),
    marginL: at('marginl'),
    marginR: at('marginr'),
    marginV: at('marginv'),
    effect: at('effect'),
    text: at('text')
  }
  // `Text` must be the last column because it absorbs all remaining commas.
  if (format.start < 0 || format.end < 0 || format.text !== columns.length - 1) return null
  return format
}

/** Default columns for ASS v4.00+ and SSA v4.00 (`Marked` occupies the `Layer` slot). */
export const DEFAULT_EVENT_FORMAT: EventFormat = build([
  'layer',
  'start',
  'end',
  'style',
  'name',
  'marginl',
  'marginr',
  'marginv',
  'effect',
  'text'
])!

/** Parses the text after `Format:`. Returns `null` if Start/End is missing or Text is not last. */
export function parseEventFormat(body: string): EventFormat | null {
  return build(body.split(',').map((c) => c.trim().toLowerCase()))
}
