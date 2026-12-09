import { describe, expect, it } from 'vitest'
import type { HashedUnit } from '../memory/context-hash'
import { planChunks, type ChunkLimits } from './chunker'
import {
  CACHED_LINE_BONUS_MS,
  countChunks,
  CUT_WINDOW,
  MIN_CHUNKS_PER_LANE,
  planLanes,
  prefixChunks,
  suffixChunks,
  type Lane,
  type LanePlanOptions
} from './segmenter'
import { estimateTokens } from './token-estimate'

const LIMITS: ChunkLimits = { maxLines: 40, maxTokens: 2000 }

/** Falas de 1,5 s a cada 2 s; `gaps` = índices seguidos de 30 s de silêncio. */
function units(
  n: number,
  o: {
    gaps?: readonly number[]
    payload?: (i: number) => string
    skip?: (i: number) => boolean
  } = {}
): HashedUnit[] {
  const out: HashedUnit[] = []
  let t = 0
  for (let i = 0; i < n; i++) {
    const payload = o.payload?.(i) ?? `Line ${i}`
    if (!o.skip?.(i))
      out.push({
        cueId: i + 1,
        hash: `h${i}`,
        contextUsed: false,
        timeIndex: i,
        startMs: t,
        endMs: t + 1500,
        plain: payload,
        unit: {
          cueId: i + 1,
          payload,
          skeleton: { head: [], tail: [], markers: {}, brs: [], inline: [] }
        }
      })
    t += 2000 + (o.gaps?.includes(i) ? 30_000 : 0)
  }
  return out
}

const heads = (lanes: HashedUnit[][][]): number[] => lanes.map((l) => l[0][0].timeIndex)
const chunkTotal = (lanes: HashedUnit[][][]): number => lanes.reduce((n, l) => n + l.length, 0)

describe('countChunks', () => {
  it('bate com planChunks (linhas, orçamento de tokens, linha maior que o orçamento)', () => {
    const payloads = Array.from({ length: 300 }, (_, i) => 'x'.repeat(((i * 7919) % 97) * 9 + 1))
    const us = units(300, { payload: (i) => payloads[i] })
    const tokens = us.map((u) => estimateTokens(u.unit.payload))
    for (const limits of [LIMITS, { maxLines: 7, maxTokens: 150 }, { maxLines: 40, maxTokens: 30 }])
      for (const [from, to] of [
        [0, 300],
        [13, 211],
        [100, 101],
        [50, 50]
      ])
        expect(countChunks(tokens, from, to, limits)).toBe(
          planChunks(us.slice(from, to), limits).length
        )
  })
})

describe('planLanes', () => {
  it('poucos chunks: uma lane só (mínimo de 2 chunks por lane)', () => {
    expect(planLanes(units(79), { maxLanes: 4, limits: LIMITS })).toHaveLength(1)
    expect(planLanes(units(120), { maxLanes: 4, limits: LIMITS })).toHaveLength(1)
    expect(planLanes(units(160), { maxLanes: 4, limits: LIMITS })).toHaveLength(2)
    expect(planLanes([], { maxLanes: 4, limits: LIMITS })).toEqual([])
  })

  it('minChunksPerLane 1: uma lane por chunk, mesmos chunks do sequencial', () => {
    const us = units(300)
    const lanes = planLanes(us, { maxLanes: 8, limits: LIMITS, minChunksPerLane: 1 })
    expect(lanes).toHaveLength(8)
    expect(chunkTotal(lanes)).toBe(planChunks(us, LIMITS).length)
    expect(planLanes(us, { maxLanes: 8, limits: LIMITS })).toHaveLength(4)
  })

  it('perJob 1: exatamente o plano sequencial', () => {
    const us = units(400)
    expect(planLanes(us, { maxLanes: 1, limits: LIMITS })).toEqual([planChunks(us, LIMITS)])
  })

  it('nunca aumenta o total de chunks (custo igual ao sequencial)', () => {
    for (const n of [160, 199, 400, 413, 777]) {
      const us = units(n, { gaps: [37, 101, 250, 333, 600] })
      const lanes = planLanes(us, { maxLanes: 4, limits: LIMITS })
      expect(chunkTotal(lanes)).toBe(planChunks(us, LIMITS).length)
      expect(lanes.flat(2).map((u) => u.cueId)).toEqual(us.map((u) => u.cueId))
    }
  })

  it('com folga, corta no maior silêncio da janela', () => {
    // 150 linhas = 4 chunks; cortes livres 70..80; ideal 75; silêncio depois do 72.
    const lanes = planLanes(units(150, { gaps: [72] }), { maxLanes: 2, limits: LIMITS })
    expect(heads(lanes)).toEqual([0, 73])
  })

  it('silêncio fora da janela não puxa o corte', () => {
    const lanes = planLanes(units(150, { gaps: [10] }), { maxLanes: 2, limits: LIMITS })
    expect(heads(lanes)[1]).toBeGreaterThanOrEqual(70)
    expect(heads(lanes)[1]).toBeLessThanOrEqual(80)
  })

  it('linhas em cache logo antes do corte valem como silêncio (o before já sai traduzido)', () => {
    // Índices 74..76 em cache (não são misses): cortar no 77 dá 3 linhas traduzidas de contexto.
    const us = units(153, { skip: (i) => i >= 74 && i <= 76 })
    const lanes = planLanes(us, { maxLanes: 2, limits: LIMITS })
    expect(heads(lanes)).toEqual([0, 77])
  })

  it('arquivo grande: rápido o bastante para o main thread', () => {
    const us = units(5000, { gaps: [900, 2100, 3700] })
    const t0 = performance.now()
    const lanes = planLanes(us, { maxLanes: 8, limits: LIMITS })
    expect(performance.now() - t0).toBeLessThan(200)
    expect(lanes).toHaveLength(8)
  })
})

/** PRNG determinístico (mulberry32): os casos aleatórios são os mesmos em toda execução. */
function rng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/**
 * `planLanes` antes da troca para prefixo/sufixo: cada candidato chamava `countChunks` duas
 * vezes (O(N²) por corte). Mantido aqui só como oráculo de equivalência.
 */
function planLanesQuadratic(misses: readonly HashedUnit[], o: LanePlanOptions): Lane[] {
  const ordered = [...misses].sort((a, b) => a.timeIndex - b.timeIndex)
  if (ordered.length === 0) return []
  const tokens = ordered.map((u) => estimateTokens(u.unit.payload))
  const count = (from: number, to: number): number => countChunks(tokens, from, to, o.limits)
  const n = ordered.length
  const k = Math.max(
    1,
    Math.min(
      Math.floor(o.maxLanes),
      Math.floor(count(0, n) / Math.max(1, o.minChunksPerLane ?? MIN_CHUNKS_PER_LANE))
    )
  )
  if (k === 1) return [planChunks(ordered, o.limits)]
  const cum = [0]
  for (const t of tokens) cum.push(cum[cum.length - 1] + Math.max(1, t))
  const segment = cum[n] / k
  const cuts: number[] = []
  let prev = 0
  for (let j = 1; j < k; j++) {
    const ideal = segment * j
    const lo = prev + 1
    const hi = n - (k - j)
    const rest = count(prev, n)
    const free = (i: number): boolean => count(prev, i) + count(i, n) === rest
    const dist = (i: number): number => Math.abs(cum[i] - ideal)
    let best = -1
    let bestScore = -Infinity
    for (let i = lo; i <= hi; i++) {
      if (dist(i) > segment * CUT_WINDOW) continue
      if (!free(i)) continue
      const gap = ordered[i].startMs - ordered[i - 1].endMs
      const cached = Math.min(5, ordered[i].timeIndex - ordered[i - 1].timeIndex - 1)
      const score = gap + cached * CACHED_LINE_BONUS_MS
      if (score > bestScore || (score === bestScore && dist(i) < dist(best))) {
        best = i
        bestScore = score
      }
    }
    if (best === -1) {
      let center = lo
      for (let i = lo; i <= hi; i++)
        if (Math.abs(cum[i] - ideal) < Math.abs(cum[center] - ideal)) center = i
      for (let d = 0; center - d >= lo || center + d <= hi; d++) {
        if (center - d >= lo && free(center - d)) {
          best = center - d
          break
        }
        if (center + d <= hi && free(center + d)) {
          best = center + d
          break
        }
      }
    }
    if (best === -1) break
    cuts.push(best)
    prev = best
  }
  const lanes: Lane[] = []
  let start = 0
  for (const cut of [...cuts, n]) {
    lanes.push(planChunks(ordered.slice(start, cut), o.limits))
    start = cut
  }
  return lanes
}

const laneIds = (lanes: Lane[]): number[][][] =>
  lanes.map((l) => l.map((c) => c.map((u) => u.cueId)))

/** Linhas aleatórias: tamanhos de 0 a ~3x o orçamento, silêncios e buracos de cache. */
function randomUnits(rand: () => number, n: number): HashedUnit[] {
  const out = units(n, {
    gaps: Array.from({ length: n }, (_, i) => i).filter(() => rand() < 0.05),
    payload: () => {
      const r = rand()
      if (r < 0.05) return ''
      if (r < 0.08) return 'y'.repeat(Math.floor(rand() * 3000))
      return 'x'.repeat(Math.floor(rand() * 400))
    },
    skip: () => rand() < 0.1
  })
  // Entrada fora de ordem: `planLanes` ordena por `timeIndex`.
  return out.sort(() => rand() - 0.5)
}

describe('suffixChunks / prefixChunks', () => {
  it('batem com countChunks em todo índice (orçamento, linhas, linha maior que o orçamento)', () => {
    const rand = rng(7)
    for (const limits of [LIMITS, { maxLines: 3, maxTokens: 60 }, { maxLines: 1, maxTokens: 10 }])
      for (let round = 0; round < 20; round++) {
        const n = Math.floor(rand() * 200)
        const tokens = Array.from({ length: n }, () =>
          rand() < 0.1 ? Math.floor(rand() * 4 * limits.maxTokens) : Math.floor(rand() * 40)
        )
        const suffix = suffixChunks(tokens, limits)
        expect(suffix).toHaveLength(n + 1)
        for (let i = 0; i <= n; i++) expect(suffix[i]).toBe(countChunks(tokens, i, n, limits))
        const from = Math.floor(rand() * (n + 1))
        const prefix = prefixChunks(tokens, from, n, limits)
        for (let i = from; i <= n; i++)
          expect(prefix[i - from]).toBe(countChunks(tokens, from, i, limits))
      }
  })
})

describe('planLanes O(K·N)', () => {
  it('saída idêntica à versão quadrática em entradas aleatórias', () => {
    const rand = rng(2026)
    const limitsSet = [LIMITS, { maxLines: 7, maxTokens: 150 }, { maxLines: 40, maxTokens: 90 }]
    for (let round = 0; round < 150; round++) {
      const us = randomUnits(rand, Math.floor(rand() * 700))
      const o: LanePlanOptions = {
        maxLanes: 1 + Math.floor(rand() * 12),
        limits: limitsSet[round % limitsSet.length],
        ...(rand() < 0.5 ? { minChunksPerLane: 1 } : {})
      }
      expect(laneIds(planLanes(us, o))).toEqual(laneIds(planLanesQuadratic(us, o)))
    }
  })

  it('3.000 falas: poucos milissegundos', () => {
    const us = units(3000, {
      gaps: [400, 1100, 1900, 2600],
      payload: (i) => `Line ${i} ${'word '.repeat(i % 13)}`
    })
    const o = { maxLanes: 16, limits: LIMITS, minChunksPerLane: 1 }
    planLanes(us, o) // aquece o JIT
    const t0 = performance.now()
    const lanes = planLanes(us, o)
    expect(performance.now() - t0).toBeLessThan(20)
    expect(lanes).toHaveLength(16)
    expect(laneIds(lanes)).toEqual(laneIds(planLanesQuadratic(us, o)))
  })
})
