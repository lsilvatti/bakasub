import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { languageNoteTags } from './language-notes'
import { buildSystemPrompt, PROMPT_RULES_VERSION } from './prompt-builder'

/**
 * Fingerprint of the fixed System Prompt text: rules, per-language notes, and glossary/style/media
 * wrappers (using constant sample content).
 */
function rulesFingerprint(): string {
  const langs = [...languageNoteTags(), 'ja']
  const variants = langs.map((targetLang) => buildSystemPrompt({ targetLang, glossary: [] }))
  variants.push(
    buildSystemPrompt({
      targetLang: 'pt-BR',
      sourceLang: 'en',
      glossary: [{ source: 'A', target: 'B', rule: 'R' }, { source: 'C' }],
      stylePrompt: 'S',
      media: 'M'
    })
  )
  return createHash('sha256').update(variants.join('\0'), 'utf8').digest('hex')
}

/**
 * History mapping version -> fixed-text fingerprint. When changing prompt text or
 * `language-notes.ts`, bump `PROMPT_RULES_VERSION` and append a new entry here. Never edit an
 * existing entry, or cached translations from older rules would be reused.
 */
const FINGERPRINTS: Readonly<Record<number, string>> = {
  1: '1c690d5fd6fe6cc6ef57f770636ea74076754c46b9c68576d20786e66c53ea4a',
  2: 'e5a6df741dce558e16c61b5e27ceb1ca1fe6a6bb835b07e83a49e84b09fa8062',
  3: '6cd39fcfeaa793e490885631e0a50379307ee4ea742b0cf2dfca9bbc600e91f8'
}

describe('PROMPT_RULES_VERSION', () => {
  it('matches the fixed System Prompt text for the current version (bump version if text changes)', () => {
    expect({ version: PROMPT_RULES_VERSION, fingerprint: rulesFingerprint() }).toEqual({
      version: PROMPT_RULES_VERSION,
      fingerprint: FINGERPRINTS[PROMPT_RULES_VERSION]
    })
  })
  it('assigns a distinct fingerprint to each version', () => {
    const values = Object.values(FINGERPRINTS)
    expect(new Set(values).size).toBe(values.length)
  })
})
