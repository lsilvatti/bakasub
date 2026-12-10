import { describe, expect, it } from 'vitest'
import { normalizeArrLanguage, parseArrMediaLanguages } from '../integrations/arr-client'
import { languageNameToTag } from './language-names'

describe('languageNameToTag', () => {
  it('maps names, aliases and native spellings, ignoring case, accents and punctuation', () => {
    expect(languageNameToTag('Portuguese (Brazil)')).toBe('pt-BR')
    expect(languageNameToTag('portuguese - brazil')).toBe('pt-BR')
    expect(languageNameToTag('Brazilian')).toBe('pt-BR')
    expect(languageNameToTag('Português (Brasil)')).toBe('pt-BR')
    expect(languageNameToTag('Portuguese (Portugal)')).toBe('pt-PT')
    expect(languageNameToTag('European Portuguese')).toBe('pt-PT')
    expect(languageNameToTag('Portuguese')).toBe('pt')
    expect(languageNameToTag('Chinese (Simplified)')).toBe('zh-Hans')
    expect(languageNameToTag('Latin American Spanish')).toBe('es-419')
  })

  it('returns null for text that is not a language name', () => {
    expect(languageNameToTag('')).toBeNull()
    expect(languageNameToTag('Commentary')).toBeNull()
    expect(languageNameToTag('pt-BR')).toBeNull()
  })
})

describe('Sonarr/Radarr language names (pt-BR diagnosis)', () => {
  it('reads every spelling of Brazilian Portuguese as pt-BR, so it covers a pt-BR target', () => {
    for (const name of [
      'Portuguese (Brazil)',
      'Brazilian',
      'Brazilian Portuguese',
      'Portuguese (Brazilian)',
      'pob',
      'pt-BR'
    ]) {
      expect(normalizeArrLanguage(name)).toBe('pt-BR')
    }
  })

  it('splits mediaInfo.subtitles and keeps the region', () => {
    expect(parseArrMediaLanguages('English / Portuguese (Brazil)')).toEqual(['en', 'pt-BR'])
    expect(parseArrMediaLanguages('eng / por')).toEqual(['en', 'pt'])
    expect(parseArrMediaLanguages('English / Brazilian')).toEqual(['en', 'pt-BR'])
  })

  it('prefers subtitleStreams over the summary string', () => {
    expect(
      parseArrMediaLanguages('English', [{ language: 'Brazilian' }, { language: 'English' }])
    ).toEqual(['pt-BR', 'en'])
  })
})
