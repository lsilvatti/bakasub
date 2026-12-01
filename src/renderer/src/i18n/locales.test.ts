import { describe, expect, it } from 'vitest'
import { i18n, resources } from '.'

type Tree = { readonly [k: string]: string | Tree }

function leaves(t: Tree, prefix = ''): [string, string][] {
  return Object.entries(t).flatMap(([k, v]) =>
    typeof v === 'string' ? [[`${prefix}${k}`, v] as [string, string]] : leaves(v, `${prefix}${k}.`)
  )
}
const vars = (s: string): string[] =>
  [...s.matchAll(/\{\{\s*(\w+(?:\s*,\s*\w+)?)\s*\}\}/g)].map((m) => m[1]).sort()

/** Variables that receive a raw quantity, so they need the app language's separators. */
const QUANTITIES = new Set(
  'count done total shown selected out max min limit used remaining requests errors warns infos tracks files videos subs wanted jobs perJob completed k'.split(
    ' '
  )
)

describe('locales', () => {
  for (const lang of Object.keys(resources) as (keyof typeof resources)[])
    it(`${lang}: every quantity is formatted in the app language ({{x, number}})`, () => {
      const raw = leaves(resources[lang].common as Tree).flatMap(([key, text]) =>
        vars(text)
          .filter((v) => QUANTITIES.has(v))
          .map((v) => `${key}: {{${v}}}`)
      )
      expect(raw).toEqual([])
    })

  for (const lang of Object.keys(resources) as (keyof typeof resources)[])
    it(`${lang}: every {{count}} string has the _one and _other plural forms`, () => {
      const all = new Map(leaves(resources[lang].common as Tree))
      for (const [key, text] of leaves(resources[lang].errors as Tree))
        all.set(`errors:${key}`, text)
      const broken = [...all].flatMap(([key, text]) => {
        if (!vars(text).some((v) => v.split(',')[0].trim() === 'count')) return []
        const base = key.replace(/_(one|other)$/, '')
        return base !== key && all.has(`${base}_one`) && all.has(`${base}_other`) ? [] : [key]
      })
      expect(broken).toEqual([])
    })

  it('singular only for exactly 1, in both languages', () => {
    const ready = (lng: string): string[] =>
      [0, 1, 2].map((count) => i18n.t('batch.status.out', { lng, count }))
    expect(ready('en')).toEqual(['0 left out', '1 left out', '2 left out'])
    // CLDR files 0 under "one" for Portuguese; the interface says "0 ficam de fora".
    expect(ready('pt-BR')).toEqual(['0 ficam de fora', '1 fica de fora', '2 ficam de fora'])
  })

  it('pt-BR agrees with a count of 1 in the batch screens', () => {
    const t = i18n.getFixedT('pt-BR')
    expect(t('batch.status.ready', { count: 1 })).toBe('1 pronto')
    expect(t('batch.summary.included', { count: 1 })).toBe('1 incluído')
    expect(t('batch.summary.includedOut', { count: 1, out: 1 })).toBe('1 incluído · 1 de fora')
    expect(t('batch.detail.progress', { done: 0, count: 1 })).toBe('0 de 1 concluído')
    expect(t('extractBatch.tracks.count', { selected: 1, count: 1 })).toBe('1 de 1 faixa')
    const fileText = t('batch.files.fromFiles', { count: 1 })
    expect(t('extractBatch.output.review', { count: 1, fileText })).toBe(
      '1 faixa de 1 arquivo será salva.'
    )
    const subText = t('muxBatch.output.subs', { count: 1 })
    expect(t('muxBatch.output.review', { count: 1, subText })).toBe(
      '1 vídeo com 1 legenda será criado.'
    )
  })

  for (const lang of Object.keys(resources).filter((l) => l !== 'en') as (keyof typeof resources)[])
    for (const ns of ['common', 'errors'] as const)
      it(`${lang}/${ns}: same keys and the same {{variables}} as English`, () => {
        const en = new Map(leaves(resources.en[ns] as Tree))
        const other = new Map(leaves(resources[lang][ns] as Tree))
        expect([...other.keys()].sort()).toEqual([...en.keys()].sort())
        for (const [key, text] of en)
          expect(vars(other.get(key)!), `${lang} ${ns}.${key}`).toEqual(vars(text))
      })
})
