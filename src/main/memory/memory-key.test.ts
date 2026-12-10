import { describe, expect, it } from 'vitest'
import { PROMPT_RULES_VERSION } from '../llm/prompt-builder'
import { canonicalLang, mediaScope, promptHash } from './memory-key'

describe('canonicalLang', () => {
  it('canonicalizes BCP-47 while preserving the region variant', () => {
    expect(canonicalLang('pt-br')).toBe('pt-BR')
    expect(canonicalLang('PT_pt'.replace('_', '-'))).toBe('pt-PT')
    expect(canonicalLang('pt-BR')).not.toBe(canonicalLang('pt-PT'))
  })
  it('throws on invalid tag', () => {
    expect(() => canonicalLang('não é tag')).toThrow(RangeError)
  })
})

describe('promptHash', () => {
  it('is never empty because the rules version is always included', () => {
    expect(promptHash([])).toMatch(/^[0-9a-f]{64}$/)
    expect(promptHash([], '   ')).toBe(promptHash([]))
  })
  it('changing the rules version changes the hash even without glossary or style', () => {
    expect(promptHash([], '', PROMPT_RULES_VERSION)).toBe(promptHash([]))
    expect(promptHash([], '', PROMPT_RULES_VERSION + 1)).not.toBe(promptHash([]))
    const g = [{ source: 'senpai' }]
    expect(promptHash(g, 'Anime', 1)).not.toBe(promptHash(g, 'Anime', 2))
  })
  it('same glossary, style, and version produce the same hash so presets share cache', () => {
    const g = [{ source: 'senpai', rule: 'manter' }]
    expect(promptHash([...g], 'Anime')).toBe(promptHash([...g], 'Anime'))
  })
  it('is independent of object key order', () => {
    expect(promptHash([{ source: 'senpai', rule: 'manter' }])).toBe(
      promptHash([{ rule: 'manter', source: 'senpai' }])
    )
  })
  it('depends on entry order (matches prompt order)', () => {
    const a = { source: 'a', rule: 'x' }
    const b = { source: 'b', rule: 'y' }
    expect(promptHash([a, b])).not.toBe(promptHash([b, a]))
  })
  it('preset style separates caches while outer whitespace does not', () => {
    expect(promptHash([], 'Anime')).not.toBe(promptHash([], 'Documentary'))
    expect(promptHash([], ' Anime ')).toBe(promptHash([], 'Anime'))
    expect(promptHash([{ source: 'a' }])).toMatch(/^[0-9a-f]{64}$/)
  })
})

describe('mediaScope', () => {
  it('encodes media identity as provider + kind + id', () => {
    expect(mediaScope({ provider: 'tmdb', kind: 'series', id: 209867 })).toBe('tmdb:series:209867')
    expect(mediaScope({ provider: 'tmdb', kind: 'movie', id: 209867 })).toBe('tmdb:movie:209867')
  })
  it("returns '' when no media is set (no TMDB or 'Include these details' off)", () => {
    expect(mediaScope(undefined)).toBe('')
    expect(mediaScope(null)).toBe('')
  })
})
