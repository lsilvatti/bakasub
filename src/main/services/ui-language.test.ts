import { describe, expect, it } from 'vitest'
import { uiLanguage } from './ui-language'

describe('Main text language', () => {
  it('setting first, then the system locale, then English', () => {
    expect(uiLanguage('en', 'pt-BR')).toBe('en')
    expect(uiLanguage(null, 'pt-PT')).toBe('pt-BR')
    expect(uiLanguage(null, 'de-DE')).toBe('en')
  })
})
