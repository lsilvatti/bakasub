/**
 * Cue speaker derived from `Cue.actor` (ASS/SSA `Name` column, VTT `<v Name>`).
 *
 * Single source of truth for what counts as a real speaker, used by both the prompt (`speaker="…"`)
 * and the Job Memory hash. Generic values left by fansubs and editors do not identify a character
 * and are discarded.
 */

/**
 * Matched case-insensitively after trimming and collapsing whitespace. Treated as no actor: omitted
 * from both the prompt and the context hash. Changing this list alters hashes — bump `CONTEXT_HASH_VERSION`.
 */
const GENERIC_ACTORS: ReadonlySet<string> = new Set([
  'default',
  'ntp',
  'main',
  'top',
  'bottom',
  'italic',
  'italics',
  'sign',
  'signs',
  'song',
  'songs',
  'lyrics',
  'op',
  'ed',
  'insert',
  'karaoke',
  'kara',
  'title',
  'caption',
  'note',
  'notes',
  'tl note',
  'tn',
  'text',
  'actor',
  'name',
  'comment',
  'none',
  'unknown',
  'alt',
  'overlap',
  'flashback'
])

/** NFC, control chars (incl. `\0` hash separator) -> space, collapsed whitespace, trimmed. Preserves case. */
function normalize(raw: string): string {
  return raw
    .normalize('NFC')
    .replace(/[\p{Cc}\s]+/gu, ' ')
    .trim()
}

/** `true` when the value does not identify a character (empty, generic, or punctuation/digits only). */
export function isGenericActor(actor: string | undefined): boolean {
  if (actor === undefined) return true
  const n = normalize(actor)
  if (!/\p{L}/u.test(n)) return true
  return GENERIC_ACTORS.has(n.toLowerCase())
}

/** Normalized speaker name (NFC, collapsed spaces, case preserved), or `undefined` if absent/generic. */
export function speakerOf(actor: string | undefined): string | undefined {
  return isGenericActor(actor) ? undefined : normalize(actor!)
}
