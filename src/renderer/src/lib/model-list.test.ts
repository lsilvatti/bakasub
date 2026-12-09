import { describe, expect, it } from 'vitest'
import type { ModelSummary } from '@shared/ipc-contract'
import {
  defaultModelListOptions,
  families,
  filterAndSortModels,
  inPriceRange,
  matchesModelQuery,
  queryTerms,
  recommendedModels
} from './model-list'

const m = (id: string, over: Partial<ModelSummary> = {}): ModelSummary => ({
  id,
  name: id,
  contextLength: 100_000,
  maxCompletionTokens: null,
  isModerated: false,
  pricing: { prompt: 1e-6, completion: 1e-6 },
  structuredOutputs: false,
  responseFormat: true,
  episodeCost: 0.02,
  ...over
})

const list = [
  m('google/a', {
    pricing: { prompt: 3e-7, completion: 2.5e-6 },
    contextLength: 1_000_000,
    structuredOutputs: true
  }),
  m('anthropic/b', { pricing: { prompt: 3e-6, completion: 1.5e-5 }, isModerated: true }),
  m('meta/c:free', { pricing: { prompt: 0, completion: 0 }, contextLength: 8_000 }),
  m('openrouter/auto', { pricing: null })
]
const ids = (xs: ModelSummary[]): string[] => xs.map((x) => x.id)
const o = defaultModelListOptions

describe('filterAndSortModels', () => {
  it('sorts by price (dynamic last) and by context', () => {
    expect(ids(filterAndSortModels(list, { ...o, sort: 'price-asc' }, []))).toEqual([
      'meta/c:free',
      'google/a',
      'anthropic/b',
      'openrouter/auto'
    ])
    expect(ids(filterAndSortModels(list, { ...o, sort: 'price-desc' }, []))[0]).toBe('anthropic/b')
    expect(ids(filterAndSortModels(list, { ...o, sort: 'context-desc' }, []))[0]).toBe('google/a')
  })

  it('filters by family, free, reliable JSON and moderation', () => {
    expect(ids(filterAndSortModels(list, { ...o, family: 'google' }, []))).toEqual(['google/a'])
    expect(ids(filterAndSortModels(list, { ...o, freeOnly: true }, []))).toEqual(['meta/c:free'])
    expect(ids(filterAndSortModels(list, { ...o, jsonOnly: true }, []))).toEqual(['google/a'])
    expect(ids(filterAndSortModels(list, { ...o, hideModerated: true }, []))).not.toContain(
      'anthropic/b'
    )
  })

  it('favorites stay first, in the chosen order', () => {
    expect(ids(filterAndSortModels(list, { ...o, sort: 'price-asc' }, ['anthropic/b']))[0]).toBe(
      'anthropic/b'
    )
    expect(families(list)).toEqual(['anthropic', 'google', 'meta', 'openrouter'])
  })
})

describe('text search', () => {
  it('matches every word against name and id, ignoring case and accents', () => {
    const named = [
      m('google/gemini-flash', { name: 'Gemini Flash' }),
      m('mistral/medium', { name: 'Mistral Médium' }),
      m('google/gemma', { name: 'Gemma' })
    ]
    expect(ids(filterAndSortModels(named, { ...o, query: 'GOOGLE flash' }, []))).toEqual([
      'google/gemini-flash'
    ])
    expect(ids(filterAndSortModels(named, { ...o, query: 'medium' }, []))).toEqual([
      'mistral/medium'
    ])
    expect(ids(filterAndSortModels(named, { ...o, query: 'médium' }, []))).toEqual([
      'mistral/medium'
    ])
    expect(filterAndSortModels(named, { ...o, query: 'gpt' }, [])).toEqual([])
  })

  it('keeps the list order and the favorites first (no fuzzy ranking)', () => {
    const query = { ...o, query: 'a', sort: 'price-asc' as const }
    expect(ids(filterAndSortModels(list, query, ['anthropic/b']))).toEqual([
      'anthropic/b',
      'meta/c:free',
      'google/a',
      'openrouter/auto'
    ])
    // Same input, same output.
    expect(filterAndSortModels(list, query, ['anthropic/b'])).toEqual(
      filterAndSortModels(list, query, ['anthropic/b'])
    )
  })

  it('a blank query matches everything', () => {
    expect(queryTerms('   ')).toEqual([])
    expect(ids(filterAndSortModels(list, { ...o, query: '  ' }, []))).toEqual(ids(list))
    expect(matchesModelQuery(list[0], queryTerms(undefined))).toBe(true)
  })
})

describe('price range', () => {
  it('both input and output prices must fit; any bound hides dynamic prices', () => {
    // google/a: 0.3 in, 2.5 out
    expect(inPriceRange(list[0], 0, 3)).toBe(true)
    expect(inPriceRange(list[0], 0, 1)).toBe(false)
    expect(inPriceRange(list[0], 0.5, null)).toBe(false)
    expect(inPriceRange(list[3], null, null)).toBe(true)
    expect(inPriceRange(list[3], 0, null)).toBe(false)
    expect(ids(filterAndSortModels(list, { ...o, priceMin: 0, priceMax: 0 }, []))).toEqual([
      'meta/c:free'
    ])
  })
})

describe('recommendedModels', () => {
  it('keeps the curated order, skips ids the catalog lacks, favorites first', () => {
    const rec = ['google/a', 'gone/x', 'anthropic/b']
    expect(ids(recommendedModels(list, rec, []))).toEqual(['google/a', 'anthropic/b'])
    expect(ids(recommendedModels(list, rec, ['anthropic/b']))).toEqual(['anthropic/b', 'google/a'])
  })

  it('lists a favorite outside the recommended list too, first', () => {
    expect(ids(recommendedModels(list, ['google/a'], ['meta/c:free']))).toEqual([
      'meta/c:free',
      'google/a'
    ])
  })

  it('skips a favorite the catalog no longer lists', () => {
    expect(ids(recommendedModels(list, ['google/a'], ['gone/x']))).toEqual(['google/a'])
  })

  it('is empty without recommendations', () => {
    expect(recommendedModels(list, [], ['google/a'])).toEqual([])
  })
})
