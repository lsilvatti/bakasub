import { describe, expect, it } from 'vitest'
import type { HashedUnit } from '../memory/context-hash'
import { buildContext, planChunks, SortedTimeline } from './chunker'
import { estimateTokens } from './token-estimate'

const unit = (cueId: number, payload: string, timeIndex = cueId - 1): HashedUnit => ({
  cueId,
  hash: `h${cueId}`,
  contextUsed: false,
  timeIndex,
  startMs: timeIndex * 1000,
  endMs: timeIndex * 1000 + 500,
  plain: payload.replace(/<[^>]+>/g, ''),
  unit: { cueId, payload, skeleton: { head: [], tail: [], markers: {}, brs: [], inline: [] } }
})

describe('estimateTokens', () => {
  it('~4 caracteres por token em escrita latina; CJK ~1 por caractere', () => {
    expect(estimateTokens('abcdefgh')).toBe(2)
    expect(estimateTokens('日本語です')).toBe(5)
    expect(estimateTokens('')).toBe(0)
  })
})

describe('planChunks', () => {
  it('ordena por timeIndex e respeita o limite de linhas', () => {
    const misses = Array.from({ length: 90 }, (_, i) => unit(i + 1, 'Oi', 89 - i))
    const chunks = planChunks(misses, { maxLines: 40, maxTokens: 10_000 })
    expect(chunks.map((c) => c.length)).toEqual([40, 40, 10])
    expect(chunks[0][0].cueId).toBe(90)
  })
  it('respeita o orçamento de tokens; linha maior que o orçamento vai sozinha', () => {
    const big = 'x'.repeat(4000) // ~1000 tokens
    const misses = [unit(1, big), unit(2, big), unit(3, 'x'.repeat(40_000)), unit(4, 'a')]
    const chunks = planChunks(misses, { maxLines: 40, maxTokens: 2000 })
    expect(chunks.map((c) => c.map((u) => u.cueId))).toEqual([[1, 2], [3], [4]])
  })
  it('vazio => nenhum chunk', () => {
    expect(planChunks([], { maxLines: 40, maxTokens: 2000 })).toEqual([])
  })
})

describe('buildContext', () => {
  const timeline = Array.from({ length: 12 }, (_, i) => unit(i + 1, `linha ${i + 1}`))
  it('5 antes (com tradução conhecida) e 2 depois (só origem), fora do chunk', () => {
    const chunk = [timeline[6], timeline[7]] // cues 7 e 8
    const known = new Map([
      [3, 'line <g1>3</g1>'],
      [6, 'line 6<br/>end']
    ])
    const ctx = buildContext(timeline, chunk, known, { before: 5, after: 2 })
    expect(ctx.before).toEqual([
      { cueId: 2, source: 'linha 2' },
      { cueId: 3, source: 'linha 3', translation: 'line 3' },
      { cueId: 4, source: 'linha 4' },
      { cueId: 5, source: 'linha 5' },
      { cueId: 6, source: 'linha 6', translation: 'line 6 end' }
    ])
    expect(ctx.after).toEqual([
      { cueId: 9, source: 'linha 9' },
      { cueId: 10, source: 'linha 10' }
    ])
  })
  it('bordas da linha do tempo', () => {
    const ctx = buildContext(timeline, [timeline[0]], new Map(), { before: 5, after: 2 })
    expect(ctx.before).toEqual([])
    expect(ctx.after.map((c) => c.cueId)).toEqual([2, 3])
  })
  it('chunk não contíguo (hits no meio): vizinhos do meio não entram, só antes/depois', () => {
    const ctx = buildContext(timeline, [timeline[3], timeline[5]], new Map(), {
      before: 1,
      after: 1
    })
    expect(ctx.before.map((c) => c.cueId)).toEqual([3])
    expect(ctx.after.map((c) => c.cueId)).toEqual([7])
  })
  it('leva o speaker do vizinho quando existe', () => {
    const t = [
      { ...unit(1, 'a'), speaker: 'Kamina' },
      unit(2, 'b'),
      { ...unit(3, 'c'), speaker: 'Yoko' }
    ]
    const ctx = buildContext(t, [t[1]], new Map([[1, 'A']]), { before: 5, after: 2 })
    expect(ctx.before).toEqual([{ cueId: 1, source: 'a', speaker: 'Kamina', translation: 'A' }])
    expect(ctx.after).toEqual([{ cueId: 3, source: 'c', speaker: 'Yoko' }])
  })
})

describe('SortedTimeline / buildContext com busca binária', () => {
  /** `buildContext` antes da busca binária: clona, ordena e filtra a linha do tempo inteira. */
  function contextReference(
    timeline: readonly HashedUnit[],
    chunk: readonly HashedUnit[],
    known: ReadonlyMap<number, string>,
    window: { before: number; after: number }
  ): ReturnType<typeof buildContext> {
    const byTime = [...timeline].sort((a, b) => a.timeIndex - b.timeIndex)
    const members = new Set(chunk.map((u) => u.cueId))
    const first = Math.min(...chunk.map((u) => u.timeIndex))
    const last = Math.max(...chunk.map((u) => u.timeIndex))
    const base = (u: HashedUnit): { cueId: number; source: string; speaker?: string } =>
      u.speaker
        ? { cueId: u.cueId, source: u.plain, speaker: u.speaker }
        : { cueId: u.cueId, source: u.plain }
    return {
      before: byTime
        .filter((u) => u.timeIndex < first && !members.has(u.cueId))
        .slice(-window.before)
        .map((u) => {
          const t = known.get(u.cueId)
          return { ...base(u), ...(t === undefined ? {} : { translation: t }) }
        }),
      after: byTime
        .filter((u) => u.timeIndex > last && !members.has(u.cueId))
        .slice(0, window.after)
        .map(base)
    }
  }

  it('lowerBound / upperBound com buracos na linha do tempo', () => {
    const t = new SortedTimeline([unit(1, 'a', 10), unit(2, 'b', 2), unit(3, 'c', 5)])
    expect(t.units.map((u) => u.timeIndex)).toEqual([2, 5, 10])
    expect([0, 2, 3, 5, 10, 11].map((x) => t.lowerBound(x))).toEqual([0, 0, 1, 1, 2, 3])
    expect([0, 2, 3, 5, 10, 11].map((x) => t.upperBound(x))).toEqual([0, 1, 1, 2, 3, 3])
    expect(new SortedTimeline([]).lowerBound(4)).toBe(0)
  })

  it('não muta a entrada', () => {
    const input = [unit(2, 'b', 1), unit(1, 'a', 0)]
    new SortedTimeline(input)
    expect(input.map((u) => u.cueId)).toEqual([2, 1])
  })

  it('mesmo contexto da versão que ordenava a cada chamada (entradas aleatórias)', () => {
    let seed = 42
    const rand = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    for (let round = 0; round < 200; round++) {
      const n = 1 + Math.floor(rand() * 60)
      // timeIndex com buracos (linhas fora da linha do tempo) e ordem embaralhada.
      const all = Array.from({ length: n }, (_, i) =>
        unit(i + 1, `linha ${i + 1}`, i * 2 + (i % 3))
      )
      const timeline = all.filter(() => rand() < 0.85).sort(() => rand() - 0.5)
      if (timeline.length === 0) continue
      const chunk = timeline.filter(() => rand() < 0.3)
      if (chunk.length === 0) chunk.push(timeline[0])
      const known = new Map(
        timeline.filter(() => rand() < 0.5).map((u) => [u.cueId, `t${u.cueId}`])
      )
      const window = { before: 1 + Math.floor(rand() * 6), after: Math.floor(rand() * 4) }
      const sorted = new SortedTimeline(timeline)
      const expected = contextReference(timeline, chunk, known, window)
      expect(buildContext(sorted, chunk, known, window)).toEqual(expected)
      expect(buildContext(timeline, chunk, known, window)).toEqual(expected)
    }
  })
})
