import { describe, expect, it } from 'vitest'
import type { JobStatus } from '../../shared/ipc-contract'
import {
  cacheGroupKey,
  isHeldForWarmup,
  warmupLaneShare,
  warmupLeader,
  type WarmupRow
} from './warmup'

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

describe('warmupLaneShare', () => {
  const group = (
    followers: number,
    status: JobStatus = 'queued'
  ): { leader: WarmupRow; rest: WarmupRow[] } => {
    const leader = row(spec({ source: '/m/Show - 01.srt' }), 'running')
    const rest = Array.from({ length: followers }, (_, i) =>
      row(spec({ source: `/m/Show - ${String(i + 2).padStart(2, '0')}.srt` }), status)
    )
    return { leader, rest }
  }

  it('o 1º: a vaga dele mais uma por arquivo do grupo esperando, até jobs.concurrency', () => {
    const { leader, rest } = group(5)
    expect(warmupLaneShare(leader, [leader, ...rest], 2)).toBe(2)
    expect(warmupLaneShare(leader, [leader, ...rest], 4)).toBe(4)
    const two = group(2)
    expect(warmupLaneShare(two.leader, [two.leader, ...two.rest], 4)).toBe(3)
  })

  it('1: quem espera, o 1º sem ninguém esperando, job avulso, memory skip, nova tentativa', () => {
    const { leader, rest } = group(3)
    const batch = [leader, ...rest]
    expect(warmupLaneShare(rest[0], batch, 4)).toBe(1)
    expect(warmupLaneShare(leader, [leader], 4)).toBe(1)
    expect(warmupLaneShare({ ...leader, batchId: null }, batch, 4)).toBe(1)
    expect(warmupLaneShare({ ...leader, artifacts: { patch: {} } }, batch, 4)).toBe(1)
    const skip = { ...leader, spec: spec({ source: '/m/Show - 01.srt', memory: 'skip' }) }
    expect(warmupLaneShare(skip, [skip, ...rest], 4)).toBe(1)
    // Os que não vão traduzir agora não contam (aguardando confirmação, concluídos).
    const idle = group(3, 'awaiting-confirmation')
    expect(warmupLaneShare(idle.leader, [idle.leader, ...idle.rest], 4)).toBe(1)
  })

  it('outro grupo esperando o 1º dele não conta', () => {
    const { leader, rest } = group(1)
    const otherLeader = row(spec({ source: '/m/A - 01.srt', media: series(2) }), 'running')
    const otherFollower = row(spec({ source: '/m/A - 02.srt', media: series(2) }))
    const batch = [leader, ...rest, otherLeader, otherFollower]
    expect(warmupLaneShare(leader, batch, 4)).toBe(2)
    expect(warmupLaneShare(otherLeader, batch, 4)).toBe(2)
  })

  it('lote grande: seguidores contados por Map, sem recalcular o hash do grupo por job', () => {
    const { leader, rest } = group(1999)
    const batch = [leader, ...rest]
    const started = performance.now()
    expect(warmupLaneShare(leader, batch, 4)).toBe(4)
    expect(performance.now() - started).toBeLessThan(2000)
    // Todos esperam o mesmo líder: 1 + 1999 seguidores, limitado por jobs.concurrency.
    expect(warmupLaneShare(leader, batch, 3000)).toBe(2000)
  })

  it('só seguidores do próprio grupo contam, mesmo com a chave repetida em outro grupo', () => {
    const { leader, rest } = group(2)
    const otherLeader = row(spec({ source: '/m/B - 01.srt', targetLang: 'es' }), 'running')
    const otherRest = [2, 3, 4].map((i) =>
      row(spec({ source: `/m/B - 0${i}.srt`, targetLang: 'es' }))
    )
    const batch = [...rest, ...otherRest, leader, otherLeader]
    expect(warmupLaneShare(leader, batch, 8)).toBe(3)
    expect(warmupLaneShare(otherLeader, batch, 8)).toBe(4)
  })
})
