import { randomInt } from 'node:crypto'
import { timingSafeEqualText } from './secret-compare'

/** RFC 4648 base32 alphabet: no 0/1/8/9, so it reads well from a terminal. */
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
const LENGTH = 8

/**
 * One-time code that proves whoever finishes the first access setup can read the server log.
 * Kept in memory only: a restart before setup prints a new one. Shown as `ABCD-EFGH`.
 */
export function generateSetupCode(): string {
  let code = ''
  for (let i = 0; i < LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)]
  return `${code.slice(0, 4)}-${code.slice(4)}`
}

/** Case, spaces and dashes do not matter: `abcd efgh` matches `ABCD-EFGH`. */
const normalize = (code: string): string => code.replace(/[\s-]/g, '').toUpperCase()

/** Constant-time check of a typed code against the expected one. */
export function setupCodeMatches(typed: string, expected: string): boolean {
  return timingSafeEqualText(normalize(typed), normalize(expected))
}
