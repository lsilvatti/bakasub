import { describe, expect, it } from 'vitest'
import type { PreflightEstimate } from '../../shared/ipc-contract'
import type { RepeatKeys } from '../jobs/artifacts'
import { batchPreflight } from './batch-preflight'

const est = (toTranslate: number, high: number, extra: object = {}): PreflightEstimate => ({
  model: { id: 'a/b', pricing: { prompt: 1, completion: 1 }, catalogFetchedAt: null },
  approximate: false,
  lines: { total: toTranslate, cached: 0, toTranslate, copies: 0, chunks: 1 },
  tokens: { input: { low: 1, high: 2 }, output: { low: 1, high: 2 } },
  cost: { low: high / 2, high },
  decision: 'needs-confirmation',
  ...extra
})

/** `n` falas de 10 tokens: `h0..h{n-1}` a partir de `from`. */
const keys = (group: string, from: number, n: number): RepeatKeys => ({
  group,
  hashes: Array.from({ length: n }, (_, i) => `h${from + i}`),
  tokens: Array.from({ length: n }, () => 10)
})

describe('batchPreflight', () => {
  it('30 falas iguais em dois arquivos de 100: 170 a traduzir, custo de 170', () => {
    const r = batchPreflight([
      { estimate: est(100, 1), repeats: keys('g', 0, 100) },
      // h70..h169: 30 em comum com o 1º.
      { estimate: est(100, 1), repeats: keys('g', 70, 100) }
    ])
    expect(r).toMatchObject({ toTranslate: 170, repeated: 30, approximate: false })
    expect(r.cost!.high).toBeCloseTo(1.7)
    expect(r.cost!.low).toBeCloseTo(0.85)
  })

  it('grupo diferente (modelo, preset, idioma ou obra) conta separado', () => {
    const r = batchPreflight([
      { estimate: est(100, 1), repeats: keys('g1', 0, 100) },
      { estimate: est(100, 1), repeats: keys('g2', 0, 100) }
    ])
    expect(r).toMatchObject({ toTranslate: 200, repeated: 0 })
    expect(r.cost!.high).toBeCloseTo(2)
  })

  it('sem chaves (memory skip, job antigo): cobrado por inteiro', () => {
    const r = batchPreflight([
      { estimate: est(100, 1) },
      { estimate: est(100, 1), repeats: keys('g', 0, 100) },
      { estimate: est(100, 1) }
    ])
    expect(r).toMatchObject({ toTranslate: 300, repeated: 0 })
    expect(r.cost!.high).toBeCloseTo(3)
  })

  it('o custo cai na proporção dos tokens das repetidas', () => {
    const first: RepeatKeys = { group: 'g', hashes: ['a', 'b'], tokens: [30, 10] }
    const second: RepeatKeys = { group: 'g', hashes: ['a', 'c'], tokens: [30, 10] }
    const r = batchPreflight([
      { estimate: est(2, 1), repeats: first },
      { estimate: est(2, 1), repeats: second }
    ])
    expect(r).toMatchObject({ toTranslate: 3, repeated: 1 })
    expect(r.cost!.high).toBeCloseTo(1.25)
  })

  it('preço dinâmico em qualquer arquivo: custo null; aproximado se algum for', () => {
    const r = batchPreflight([
      { estimate: est(1, 1, { approximate: true }) },
      { estimate: est(1, 1, { cost: null }) }
    ])
    expect(r).toMatchObject({ cost: null, approximate: true, toTranslate: 2 })
  })

  it('lote vazio', () => {
    expect(batchPreflight([])).toEqual({
      toTranslate: 0,
      repeated: 0,
      cost: { low: 0, high: 0 },
      approximate: false
    })
  })
})
