import { describe, expect, it } from 'vitest'
import type { ModelInfo } from '../llm/model-catalog'
import { RECOMMENDED_MODEL_IDS, recommendedIds } from '../llm/recommended-models'
import { episodeCost } from './episode-cost'

const model = (over: Partial<ModelInfo> = {}): ModelInfo => ({
  id: 'x/y',
  name: 'Y',
  contextLength: 100_000,
  maxCompletionTokens: null,
  isModerated: false,
  pricing: { prompt: 1e-6, completion: 4e-6 },
  structuredOutputs: true,
  responseFormat: true,
  tokenizer: 'GPT',
  ...over
})

describe('episodeCost', () => {
  it('is deterministic and scales with the price', () => {
    const a = episodeCost(model())!
    expect(episodeCost(model())).toBe(a)
    const double = episodeCost(model({ pricing: { prompt: 2e-6, completion: 8e-6 } }))!
    expect(double).toBeCloseTo(a * 2, 12)
  })

  it('stays in a plausible range for a cheap model (800 lines)', () => {
    // US$ 0.10 / 0.30 per 1M tokens: well above US$ 0.0085 (ranking, no context) and below US$ 0.05.
    const c = episodeCost(model({ pricing: { prompt: 1e-7, completion: 3e-7 } }))!
    expect(c).toBeGreaterThan(0.0085 / 10)
    expect(c).toBeLessThan(0.05)
  })

  it('is null for a dynamic price and zero for a free model', () => {
    expect(episodeCost(model({ pricing: null }))).toBeNull()
    expect(episodeCost(model({ pricing: { prompt: 0, completion: 0 } }))).toBe(0)
  })

  it('counts the JSON schema only for models with structured outputs', () => {
    const withSchema = episodeCost(model())!
    const without = episodeCost(model({ structuredOutputs: false }))!
    expect(withSchema).toBeGreaterThan(without)
  })

  it('an approximate tokenizer widens the estimate (midpoint above the exact count)', () => {
    expect(episodeCost(model({ tokenizer: 'Claude' }))!).toBeGreaterThan(episodeCost(model())!)
  })
})

describe('recommendedIds', () => {
  it('keeps the curated order and drops models missing from the catalog', () => {
    const present = ['openai/gpt-5.6-luna', 'other/z', 'deepseek/deepseek-v4.1-flash-1017']
    expect(recommendedIds(present)).toEqual([
      'deepseek/deepseek-v4.1-flash-1017',
      'openai/gpt-5.6-luna'
    ])
    expect(recommendedIds([])).toEqual([])
  })

  it('the curated list has no free or duplicate ids', () => {
    expect(new Set(RECOMMENDED_MODEL_IDS).size).toBe(RECOMMENDED_MODEL_IDS.length)
    expect(RECOMMENDED_MODEL_IDS.some((id) => id.endsWith(':free'))).toBe(false)
  })
})
