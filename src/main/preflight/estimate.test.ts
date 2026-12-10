import { describe, expect, it } from 'vitest'
import { REASONING_SLACK_TOKENS } from '../llm/chunk-translator'
import { buildContext, DEFAULT_CHUNK_LIMITS, DEFAULT_CONTEXT_WINDOW } from '../llm/chunker'
import type { ModelInfo } from '../llm/model-catalog'
import { buildSystemPrompt, buildTranslateMessage } from '../llm/prompt-builder'
import { planLanes } from '../llm/segmenter'
import { computeContextHashes } from '../memory/context-hash'
import type { DocumentLookup } from '../memory/job-memory.service'
import { assFormat } from '../parsers/ass'
import { srtFormat } from '../parsers/srt'
import { estimatePreflight } from './estimate'
import { countMessageTokens } from './token-counter'

const GPT: ModelInfo = {
  id: 'openai/gpt-x',
  name: 'GPT',
  contextLength: 100000,
  maxCompletionTokens: 8000,
  isModerated: false,
  pricing: { prompt: 0.000001, completion: 0.000004 },
  structuredOutputs: true,
  responseFormat: true,
  tokenizer: 'GPT'
}
const doc = srtFormat.parse(
  Array.from(
    { length: 50 },
    (_, i) =>
      `${i + 1}\n00:00:${String(i).padStart(2, '0')},000 --> 00:00:${String(i).padStart(2, '0')},500\nSentence number ${i} is <i>here</i>.\n`
  ).join('\n')
)
const allMisses = (): DocumentLookup => ({
  hits: new Map(),
  misses: computeContextHashes(doc),
  copies: new Map()
})
const base = {
  doc,
  preset: { glossary: [] as unknown[], prompt: '' },
  targetLang: 'pt-BR',
  catalogFetchedAt: 0
}

describe('estimatePreflight', () => {
  it('computes exact lines, chunks, tokens, and cost for GPT on all misses (range from retries only)', () => {
    const e = estimatePreflight({ ...base, model: GPT, lookup: allMisses() })
    expect(e.lines).toEqual({ total: 50, cached: 0, toTranslate: 50, copies: 0, chunks: 2 })
    expect(e.approximate).toBe(false)
    expect(e.tokens.input.low).toBeGreaterThan(500)
    expect(e.tokens.input.high).toBe(Math.ceil(e.tokens.input.low * 1.15))
    expect(e.cost!.low).toBeCloseTo(
      e.tokens.input.low * 0.000001 + e.tokens.output.low * 0.000004,
      12
    )
    expect(e.cost!.high).toBeGreaterThan(e.cost!.low)
    expect(e.model).toEqual({
      id: GPT.id,
      pricing: GPT.pricing,
      catalogFetchedAt: new Date(0).toISOString()
    })
  })

  it('reduces line and token counts on cache hits', () => {
    const all = computeContextHashes(doc)
    const hits = new Map(
      all.slice(0, 45).map((u) => [u.cueId, { translated: `PT ${u.unit.payload}`, unit: u }])
    )
    const e = estimatePreflight({
      ...base,
      model: GPT,
      lookup: { hits, misses: all.slice(45), copies: new Map() }
    })
    const full = estimatePreflight({ ...base, model: GPT, lookup: allMisses() })
    expect(e.lines).toEqual({ total: 50, cached: 45, toTranslate: 5, copies: 0, chunks: 1 })
    expect(e.tokens.input.low).toBeLessThan(full.tokens.input.low)
  })

  it('counts duplicate copies in total without adding requests or tokens', () => {
    const all = computeContextHashes(doc)
    const copies = new Map([[all[0].cueId, all.slice(40)]])
    const e = estimatePreflight({
      ...base,
      model: GPT,
      lookup: { hits: new Map(), misses: all.slice(0, 40), copies }
    })
    const only40 = estimatePreflight({
      ...base,
      model: GPT,
      lookup: { hits: new Map(), misses: all.slice(0, 40), copies: new Map() }
    })
    expect(e.lines).toEqual({ total: 50, cached: 0, toTranslate: 40, copies: 10, chunks: 1 })
    expect(e.tokens).toEqual(only40.tokens)
  })

  it('marks non-GPT tokenizers as approximate with a ±20% band beyond retries', () => {
    const exact = estimatePreflight({ ...base, model: GPT, lookup: allMisses() })
    const e = estimatePreflight({
      ...base,
      model: { ...GPT, tokenizer: 'Claude' },
      lookup: allMisses()
    })
    expect(e.approximate).toBe(true)
    expect(e.tokens.input.low).toBe(Math.floor(exact.tokens.input.low * 0.8))
    expect(e.tokens.input.high).toBe(Math.ceil(exact.tokens.input.low * 1.15 * 1.2))
  })

  it('uses floor provider pricing for low cost and max of floor and catalog for high cost', () => {
    const floorPricing = { prompt: 0.0000005, completion: 0.000005 }
    const e = estimatePreflight({
      ...base,
      model: { ...GPT, routing: { floorPricing } },
      lookup: allMisses()
    })
    expect(e.cost!.low).toBeCloseTo(
      e.tokens.input.low * 0.0000005 + e.tokens.output.low * 0.000005,
      12
    )
    // Input: catalog price (higher); output: floor provider price (higher than catalog).
    expect(e.cost!.high).toBeCloseTo(
      e.tokens.input.high * 0.000001 + e.tokens.output.high * 0.000005,
      12
    )
    expect(e.model.pricing).toEqual(GPT.pricing)
  })

  it('adds per-request reasoning slack to high output and cost when reasoning is mandatory', () => {
    const plain = estimatePreflight({ ...base, model: GPT, lookup: allMisses() })
    const reasoning = {
      mandatory: true,
      supportedEfforts: ['low', 'high'],
      supportsMaxTokens: false
    } as const
    const e = estimatePreflight({ ...base, model: { ...GPT, reasoning }, lookup: allMisses() })
    const slack = Math.ceil(e.lines.chunks * REASONING_SLACK_TOKENS * 1.15)
    expect(e.tokens.input).toEqual(plain.tokens.input)
    expect(e.tokens.output.low).toBe(plain.tokens.output.low)
    expect(e.tokens.output.high).toBe(plain.tokens.output.high + slack)
    expect(e.cost!.low).toBeCloseTo(plain.cost!.low, 12)
    expect(e.cost!.high).toBeCloseTo(plain.cost!.high + slack * GPT.pricing!.completion, 12)
    // Optional reasoning: no slack added.
    const off = estimatePreflight({
      ...base,
      model: { ...GPT, reasoning: { ...reasoning, mandatory: false } },
      lookup: allMisses()
    })
    expect(off.tokens.output).toEqual(plain.tokens.output)
  })

  it('returns null cost while still counting tokens for dynamic pricing', () => {
    const e = estimatePreflight({ ...base, model: { ...GPT, pricing: null }, lookup: allMisses() })
    expect(e.cost).toBeNull()
    expect(e.tokens.output.low).toBeGreaterThan(0)
  })

  it('includes glossary in the system prompt for every chunk', () => {
    const plain = estimatePreflight({ ...base, model: GPT, lookup: allMisses() })
    const withGlossary = estimatePreflight({
      ...base,
      preset: {
        glossary: [{ source: 'senpai', rule: 'keep Japanese honorifics as they are' }],
        prompt: ''
      },
      model: GPT,
      lookup: allMisses()
    })
    expect(withGlossary.tokens.input.low).toBeGreaterThan(plain.tokens.input.low + 2 * 8)
  })

  it('tokenizes system prompt once with same total input as summing [system, user] per chunk', () => {
    const model = { ...GPT, structuredOutputs: false }
    const preset = { glossary: [] as unknown[], prompt: 'Anime: keep honorifics.' }
    const e = estimatePreflight({ ...base, preset, model, lookup: allMisses() })
    const misses = computeContextHashes(doc)
    const system = buildSystemPrompt({
      targetLang: base.targetLang,
      glossary: [],
      stylePrompt: preset.prompt
    })
    const [lane] = planLanes(misses, { maxLanes: 1, limits: DEFAULT_CHUNK_LIMITS })
    const known = new Map<number, string>()
    let expected = 0
    for (const chunk of lane) {
      const user = buildTranslateMessage({
        context: buildContext(misses, chunk, known, DEFAULT_CONTEXT_WINDOW),
        targets: chunk.map((u) => ({ cueId: u.cueId, payload: u.unit.payload, speaker: u.speaker }))
      })
      expected += countMessageTokens([
        { role: 'system', content: system },
        { role: 'user', content: user }
      ])
      for (const u of chunk) known.set(u.cueId, u.unit.payload)
    }
    expect(lane.length).toBe(2)
    expect(e.tokens.input.low).toBe(expected)
  })

  it('returns zero tokens and cost when nothing needs translation', () => {
    const all = computeContextHashes(doc)
    const hits = new Map(all.map((u) => [u.cueId, { translated: u.unit.payload, unit: u }]))
    const e = estimatePreflight({
      ...base,
      model: GPT,
      lookup: { hits, misses: [], copies: new Map() }
    })
    expect(e.lines.chunks).toBe(0)
    expect(e.tokens).toEqual({ input: { low: 0, high: 0 }, output: { low: 0, high: 0 } })
    expect(e.cost).toEqual({ low: 0, high: 0 })
  })

  it('counts ASS speaker (Name) in input tokens without affecting output tokens', () => {
    const ass = (name: string): ReturnType<typeof assFormat.parse> =>
      assFormat.parse(
        `[Events]\n${Array.from(
          { length: 20 },
          (_, i) =>
            `Dialogue: 0,0:00:${String(i).padStart(2, '0')}.00,0:00:59.00,Default,${name},0,0,0,,Sentence number ${i} here.`
        ).join('\n')}\n`
      )
    const run = (name: string): ReturnType<typeof estimatePreflight> => {
      const d = ass(name)
      return estimatePreflight({
        ...base,
        doc: d,
        model: GPT,
        lookup: { hits: new Map(), misses: computeContextHashes(d), copies: new Map() }
      })
    }
    const without = run('')
    const generic = run('Default')
    const named = run('Kamina')
    expect(generic.tokens).toEqual(without.tokens)
    expect(named.tokens.input.low).toBeGreaterThan(without.tokens.input.low)
    expect(named.tokens.output).toEqual(without.tokens.output)
  })
})
