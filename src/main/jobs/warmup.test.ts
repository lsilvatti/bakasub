import { describe, expect, it } from 'vitest'
import type { JobStatus } from '../../shared/ipc-contract'
import { cacheGroupKey, isHeldForWarmup, warmupLeader, type WarmupRow } from './warmup'

const spec = (over: Record<string, unknown> = {}): Record<string, unknown> => ({
  kind: 'translate',
  source: '/m/Show - 01.srt',
  targetLang: 'pt-BR',
  preset: { model: 'a/b', glossary: [], prompt: '' },
  ...over
})
let n = 0
const row = (
  s: Record<string, unknown>,
  status: JobStatus = 'queued',
  artifacts: Record<string, unknown> = {}
): WarmupRow => ({
  id: `j${++n}`,
  batchId: 'b1',
  status,
  spec: s,
  artifacts,
  createdAt: new Date(n)
})
const series = (id: number): Record<string, unknown> => ({
  details: { provider: 'tmdb', kind: 'series', id }
})
const ep = (season: number, episode: number): Record<string, unknown> => ({
  ...series(1),
  episode: { season, episode, title: '' }
})

describe('cacheGroupKey', () => {
  it('idioma canônico, modelo, prompt e obra; contexto da fala fica de fora', () => {
    expect(cacheGroupKey(spec({ targetLang: 'pt-br' }))).toBe(cacheGroupKey(spec()))
    expect(cacheGroupKey(spec({ media: ep(1, 2) }))).toBe(cacheGroupKey(spec({ media: ep(1, 9) })))
    for (const other of [
      { targetLang: 'es' },
      { preset: { model: 'c/d', glossary: [], prompt: '' } },
      { preset: { model: 'a/b', glossary: [], prompt: 'Formal.' } },
      { media: series(2) }
    ])
      expect(cacheGroupKey(spec(other))).not.toBe(cacheGroupKey(spec()))
  })

  it('fora do aquecimento: extração, mux e memory skip', () => {
    expect(cacheGroupKey(spec({ kind: 'extract' }))).toBeNull()
    expect(cacheGroupKey(spec({ kind: 'mux' }))).toBeNull()
    expect(cacheGroupKey(spec({ memory: 'skip' }))).toBeNull()
    expect(cacheGroupKey(spec({ kind: 'pipeline', memory: 'use' }))).not.toBeNull()
  })
})

describe('warmupLeader', () => {
  it('temporada/episódio antes do nome do arquivo e da ordem de inserção', () => {
    const e3 = row(spec({ source: '/m/a.srt', media: ep(1, 3) }))
    const e10 = row(spec({ source: '/m/b.srt', media: ep(1, 10) }))
    const s2 = row(spec({ source: '/m/0.srt', media: ep(2, 1) }))
    expect(warmupLeader(s2, [s2, e10, e3])?.id).toBe(e3.id)
  })

  it('sem episódio: nome do arquivo em ordem natural', () => {
    const f10 = row(spec({ source: '/m/Show - 10.srt' }))
    const f2 = row(spec({ source: '/m/Show - 2.srt' }))
    expect(warmupLeader(f10, [f10, f2])?.id).toBe(f2.id)
  })

  it('grupos separados no mesmo lote', () => {
    const a1 = row(spec({ source: '/m/1.srt' }))
    const b2 = row(spec({ source: '/m/2.srt', preset: { model: 'c/d', glossary: [], prompt: '' } }))
    expect(warmupLeader(b2, [a1, b2])?.id).toBe(b2.id)
  })
})

describe('isHeldForWarmup', () => {
  const pair = (
    leaderStatus: JobStatus,
    artifacts: Record<string, unknown> = {}
  ): { leader: WarmupRow; follower: WarmupRow; batch: WarmupRow[] } => {
    const leader = row(spec({ source: '/m/1.srt' }), leaderStatus, artifacts)
    const follower = row(spec({ source: '/m/2.srt' }))
    return { leader, follower, batch: [follower, leader] }
  }

  it('espera enquanto o 1º vai traduzir; o 1º nunca espera', () => {
    for (const s of ['queued', 'running'] as const) {
      const { leader, follower, batch } = pair(s)
      expect(isHeldForWarmup(follower, batch)).toBe(true)
      expect(isHeldForWarmup(leader, batch)).toBe(false)
    }
  })

  it('libera com a tradução gravada ou com o 1º fora da fila', () => {
    const translated = pair('running', { translate: {} })
    expect(isHeldForWarmup(translated.follower, translated.batch)).toBe(false)
    for (const s of [
      'failed',
      'cancelled',
      'interrupted',
      'completed',
      'awaiting-confirmation'
    ] as const) {
      const { follower, batch } = pair(s)
      expect(isHeldForWarmup(follower, batch)).toBe(false)
    }
  })

  it('não espera: job avulso, memory skip e nova tentativa de falas', () => {
    const { follower, batch } = pair('running')
    expect(isHeldForWarmup({ ...follower, batchId: null }, batch)).toBe(false)
    expect(isHeldForWarmup({ ...follower, spec: spec({ memory: 'skip' }) }, batch)).toBe(false)
    expect(isHeldForWarmup({ ...follower, artifacts: { patch: {} } }, batch)).toBe(false)
  })
})
