import { describe, expect, it } from 'vitest'
import {
  bazarrLanguageToBcp47,
  parseLanguageEquivalences,
  profileLanguages
} from './bazarr-languages'

describe('bazarrLanguageToBcp47', () => {
  it.each([
    ['por', 'pt'],
    ['pt', 'pt'],
    ['pob', 'pt-BR'],
    ['pb', 'pt-BR'],
    ['spl', 'es-419'],
    ['ea', 'es-419'],
    ['zht', 'zh-TW'],
    ['zt', 'zh-TW'],
    ['spa-MX', 'es-MX'],
    ['eng', 'en'],
    ['fre', 'fr'],
    ['ja', 'ja']
  ])('maps %s -> %s', (raw, expected) => {
    expect(bazarrLanguageToBcp47(raw)).toBe(expected)
  })

  it.each(['', '  ', 'xx', 'und', '???'])('rejects %j', (raw) => {
    expect(bazarrLanguageToBcp47(raw)).toBeNull()
  })
})

describe('parseLanguageEquivalences', () => {
  it('keeps the one-way direction: a subtitle in `from` satisfies a wanted `to`', () => {
    expect(parseLanguageEquivalences(['por:pob'])).toEqual([{ from: 'pt', to: 'pt-BR' }])
    expect(parseLanguageEquivalences(['pob:por'])).toEqual([{ from: 'pt-BR', to: 'pt' }])
  })

  it('drops forced variants, self-pairs, unknown languages, malformed entries and duplicates', () => {
    expect(
      parseLanguageEquivalences([
        'por:pob',
        'por:pob',
        'spa-MX:spl',
        'eng@hi:eng',
        'eng:eng@forced',
        'eng@forced:eng',
        'eng@hi:fre',
        'not-a-mapping',
        'a:b:c',
        'xx:eng',
        'eng@cc:fre',
        42,
        null
      ])
    ).toEqual([
      { from: 'pt', to: 'pt-BR' },
      { from: 'es-MX', to: 'es-419' },
      { from: 'en', to: 'fr' }
    ])
  })
})

describe('profileLanguages', () => {
  it('maps Bazarr code2 entries, dedupes and excludes forced-only entries', () => {
    expect(
      profileLanguages([
        { language: 'pb', forced: 'False' },
        { language: 'en', forced: 'True' },
        { language: 'pt', forced: false },
        { language: 'pb' },
        { language: 'zz' },
        { language: 'ja', forced: true }
      ])
    ).toEqual(['pt-BR', 'pt'])
  })
})
