import type { Cue } from './types'

/** ASS hard space (`\h`); treated as a regular space in plain text and hashes. */
const HARD_SPACE = /\\h/g
const WHITESPACE_RUN = /\s+/gu

/**
 * Plain text of a cue: concatenated text nodes with tags stripped, and line breaks and `\h`
 * converted to spaces. Used for letter detection (coverage), word counts, and Job Memory context.
 */
export function cuePlainText(cue: Pick<Cue, 'nodes'>): string {
  let out = ''
  for (const node of cue.nodes) {
    if (node.type === 'text') out += node.value.replace(HARD_SPACE, ' ')
    else if (node.type === 'br') out += ' '
  }
  return out
}

/**
 * Canonical form for Job Memory hashing: NFC, `\h` -> space, collapsed whitespace, trimmed.
 * Case and punctuation are preserved ("OK." and "ok." may require different translations).
 * Idempotent. Changing these rules requires bumping the hash version (`v1`).
 */
export function normalizeForHash(s: string): string {
  return s.normalize('NFC').replace(HARD_SPACE, ' ').replace(WHITESPACE_RUN, ' ').trim()
}
