import { describe, expect, it } from 'vitest'
import type { ModelList } from '@shared/ipc-contract'
import { targetLanguageFor } from './languages'
import { proposedLanguage, proposedModel } from './welcome-defaults'

const list = (ids: string[], recommended: string[]): ModelList =>
  ({
    models: ids.map((id) => ({ id })),
    recommended,
    fetchedAt: '',
    offline: false
  }) as ModelList

describe('targetLanguageFor', () => {
  it.each([
    ['pt-BR', 'pt-BR'],
    ['pt_br', 'pt-BR'],
    ['pt', 'pt-BR'],
    ['pt-PT', 'pt-PT'],
    ['en-US', 'en'],
    ['es-MX', 'es'],
    ['es-419', 'es-419'],
    ['zh-CN', 'zh-Hans'],
    ['zh-TW', 'zh-Hant'],
    ['zh-Hant-HK', 'zh-Hant'],
    ['no', 'nb'],
    ['tl', 'fil']
  ])('%s -> %s', (requested, expected) => {
    expect(targetLanguageFor(requested)).toBe(expected)
  })

  it('has nothing for an unknown or missing language', () => {
    expect(targetLanguageFor('xx-YY')).toBeNull()
    expect(targetLanguageFor(undefined)).toBeNull()
    expect(targetLanguageFor('')).toBeNull()
  })
})

describe('proposedLanguage', () => {
  const sources = ['en']

  it('is the app language when the person chose one', () => {
    expect(proposedLanguage('pt-BR', sources, ['en-US'])).toBe('pt-BR')
  })

  it('skips an app language the person translates from and falls back to the system', () => {
    expect(proposedLanguage('en', sources, ['pt-BR', 'en-US'])).toBe('pt-BR')
    expect(proposedLanguage('en', sources, ['es-MX'])).toBe('es')
  })

  it('takes the first system language that is a target and not a source', () => {
    expect(proposedLanguage(null, sources, ['xx', 'en-GB', 'fr-CA'])).toBe('fr')
  })

  it('proposes nothing when only source languages are left', () => {
    expect(proposedLanguage('en', sources, ['en-US', 'en'])).toBeNull()
    expect(proposedLanguage(null, sources, ['xx'])).toBeNull()
  })

  it('compares source languages by the target they map to', () => {
    expect(proposedLanguage('pt-BR', ['pt-BR'], ['pt', 'de-DE'])).toBe('de')
  })
})

describe('proposedModel', () => {
  it('is the first recommended model the catalog has', () => {
    expect(proposedModel(list(['b', 'c'], ['a', 'b', 'c']))).toBe('b')
  })

  it('is null without a recommendation in the catalog, or without a catalog', () => {
    expect(proposedModel(list(['x'], ['a']))).toBeNull()
    expect(proposedModel(undefined)).toBeNull()
  })
})
