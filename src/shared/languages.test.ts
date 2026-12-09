import { describe, expect, it } from 'vitest'
import { canonicalTag, toBcp47 } from './languages'

describe('toBcp47', () => {
  it.each([
    ['bos', 'bs'],
    ['ice', 'is'],
    ['isl', 'is'],
    ['alb', 'sq'],
    ['sqi', 'sq'],
    ['baq', 'eu'],
    ['wel', 'cy'],
    ['glg', 'gl'],
    ['mac', 'mk'],
    ['afr', 'af'],
    ['pob', 'pt-BR'],
    ['JPN', 'ja']
  ])('%s -> %s', (iso, bcp) => {
    expect(toBcp47(iso)).toBe(bcp)
  })

  it('returns undefined for unknown, empty and undetermined codes', () => {
    expect(toBcp47(undefined)).toBeUndefined()
    expect(toBcp47('und')).toBeUndefined()
    expect(toBcp47('xxx')).toBeUndefined()
  })
})

describe('canonicalTag', () => {
  it('rejects und and invalid tags', () => {
    expect(canonicalTag('und')).toBeUndefined()
    expect(canonicalTag('not a tag')).toBeUndefined()
    expect(canonicalTag('pt-br')).toBe('pt-BR')
  })
})
