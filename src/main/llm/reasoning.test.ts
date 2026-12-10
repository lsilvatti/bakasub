import { describe, expect, it } from 'vitest'
import { parseModel, type ModelInfo } from './model-catalog'
import { planReasoning, reasoningStarved } from './reasoning'
import { estimateTokens } from './token-estimate'

/** Real `reasoning` objects from `GET /api/v1/models` (verified 2026-11-22). */
const CATALOG = {
  'nvidia/nemotron-3-super-120b-a12b': {
    mandatory: false,
    default_enabled: true,
    supports_max_tokens: true,
    supported_efforts: ['medium', 'low', 'none'],
    default_effort: 'medium'
  },
  'xiaomi/mimo-v2.6-flash': { mandatory: false },
  'anthropic/claude-haiku-5.5': {
    mandatory: false,
    supported_efforts: ['max', 'xhigh', 'high', 'medium', 'low', 'none'],
    default_effort: 'medium'
  },
  'google/gemini-3.1-flash-lite': {
    mandatory: false,
    default_enabled: true,
    supported_efforts: ['high', 'medium', 'low', 'minimal', 'none'],
    default_effort: 'minimal'
  },
  'google/gemini-2.5-flash-lite': { mandatory: false },
  /** Representative shapes for models with mandatory reasoning. */
  'x/mandatory-efforts': {
    mandatory: true,
    supported_efforts: ['high', 'medium', 'low'],
    default_effort: 'medium'
  },
  'x/mandatory-bare': { mandatory: true },
  'x/default-off': { mandatory: false, default_enabled: false }
} as const

const model = (id: keyof typeof CATALOG, params = ['reasoning', 'include_reasoning']): ModelInfo =>
  parseModel({ id, supported_parameters: params, reasoning: CATALOG[id] })!

describe('parseModel: reasoning', () => {
  it('normalizes the catalog reasoning object', () => {
    expect(model('nvidia/nemotron-3-super-120b-a12b').reasoning).toEqual({
      mandatory: false,
      supportedEfforts: ['medium', 'low', 'none'],
      defaultEnabled: true,
      supportsMaxTokens: true
    })
    expect(model('xiaomi/mimo-v2.6-flash').reasoning).toEqual({
      mandatory: false,
      supportsMaxTokens: false
    })
  })
  it('omits reasoning when object is missing, unsupported, or invalid', () => {
    expect(
      parseModel({ id: 'a/b', supported_parameters: ['reasoning'] })!.reasoning
    ).toBeUndefined()
    expect(model('xiaomi/mimo-v2.6-flash', ['temperature']).reasoning).toBeUndefined()
    expect(
      parseModel({ id: 'a/b', supported_parameters: ['reasoning'], reasoning: 'yes' })
    ).toMatchObject({ id: 'a/b' })
  })
  it('discards unknown effort levels', () => {
    const m = parseModel({
      id: 'a/b',
      supported_parameters: ['reasoning'],
      reasoning: { mandatory: true, supported_efforts: ['turbo', 'low'] }
    })!
    expect(m.reasoning?.supportedEfforts).toEqual(['low'])
  })
})

describe('planReasoning', () => {
  it('uses effort none when supported (Nemotron, Haiku 5.5, Gemini 3.1)', () => {
    for (const id of [
      'nvidia/nemotron-3-super-120b-a12b',
      'anthropic/claude-haiku-5.5',
      'google/gemini-3.1-flash-lite'
    ] as const)
      expect(planReasoning(model(id))).toEqual({ request: { effort: 'none' }, needsSlack: false })
  })
  it('uses enabled: false when disableable without effort list (MiMo, Gemini 2.5)', () => {
    for (const id of ['xiaomi/mimo-v2.6-flash', 'google/gemini-2.5-flash-lite'] as const)
      expect(planReasoning(model(id))).toEqual({ request: { enabled: false }, needsSlack: false })
  })
  it('uses lowest supported effort plus slack when mandatory, or slack only without effort list', () => {
    expect(planReasoning(model('x/mandatory-efforts'))).toEqual({
      request: { effort: 'low' },
      needsSlack: true
    })
    expect(planReasoning(model('x/mandatory-bare'))).toEqual({ needsSlack: true })
  })
  it('returns no request and no slack when uncontrolled or disabled by default', () => {
    expect(planReasoning(parseModel({ id: 'a/b' })!)).toEqual({ needsSlack: false })
    expect(planReasoning(model('x/default-off'))).toEqual({ needsSlack: false })
  })
})

describe('reasoningStarved', () => {
  const s = (
    content: string,
    completionTokens: number | null,
    reasoningTokens: number | null
  ): boolean => reasoningStarved({ content, completionTokens, reasoningTokens }, estimateTokens)
  it('uses reasoning_tokens when present', () => {
    expect(s('', 256, 256)).toBe(true)
    expect(s('{"1":"Olá', 256, 200)).toBe(true)
    expect(s('{"1":"x".repeat(300)', 1000, 10)).toBe(false)
  })
  it('detects starvation when visible text is much smaller than billed completion tokens', () => {
    expect(s('', 256, null)).toBe(true)
    expect(s('x'.repeat(4000), 1000, null)).toBe(false)
  })
  it('flags only empty content when usage is unavailable', () => {
    expect(s('  ', null, null)).toBe(true)
    expect(s('{"1":"PT', null, null)).toBe(false)
  })
})
