import { describe, expect, it } from 'vitest'
import { resources } from '.'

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
