import type { HashedUnit } from '../memory/context-hash'
import { estimateTokens } from './token-estimate'

export interface ChunkLimits {
  /** Padrão 40. */
  readonly maxLines: number
  /** Orçamento estimado do `<target>`. Padrão 2000. */
  readonly maxTokens: number
}

export const DEFAULT_CHUNK_LIMITS: ChunkLimits = { maxLines: 40, maxTokens: 2000 }
export const DEFAULT_CONTEXT_WINDOW = { before: 5, after: 2 } as const

/**
 * Agrupa os misses em chunks sequenciais, na ordem da linha do tempo. Guloso: fecha o chunk ao
 * atingir `maxLines` ou quando a próxima linha estouraria `maxTokens` (uma linha maior que o
 * orçamento vai sozinha).
 */
export function planChunks(misses: readonly HashedUnit[], limits: ChunkLimits): HashedUnit[][] {
  const ordered = [...misses].sort((a, b) => a.timeIndex - b.timeIndex)
  const chunks: HashedUnit[][] = []
  let current: HashedUnit[] = []
  let tokens = 0
  for (const u of ordered) {
    const t = estimateTokens(u.unit.payload)
    if (
      current.length > 0 &&
      (current.length >= limits.maxLines || tokens + t > limits.maxTokens)
    ) {
      chunks.push(current)
      current = []
      tokens = 0
    }
    current.push(u)
    tokens += t
  }
  if (current.length > 0) chunks.push(current)
  return chunks
}

export interface ContextLine {
  readonly cueId: number
  /** Texto puro de origem (sem marcadores). */
  readonly source: string
  /** Texto puro da tradução já conhecida (cache ou chunk anterior). */
  readonly translation?: string
  /** Falante da linha, quando conhecido (`HashedUnit.speaker`). */
  readonly speaker?: string
}

export interface ChunkContext {
  readonly before: readonly ContextLine[]
  readonly after: readonly ContextLine[]
}

/** Payload traduzido -> texto puro (marcadores removidos, `<br/>` como espaço). */
export function payloadPlain(payload: string): string {
  return payload
    .replace(/<br\/>/g, ' ')
    .replace(/<\/?g[1-9]\d*>|<x[1-9]\d*\/>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Linha do tempo dos traduzíveis já ordenada por `timeIndex` (sort estável, uma vez por job).
 * `buildContext` roda a cada chunk e a cada reparo: com ela, cada chamada é O(log N + janela)
 * em vez de clonar e ordenar a linha do tempo inteira.
 */
export class SortedTimeline {
  readonly units: readonly HashedUnit[]

  constructor(units: readonly HashedUnit[]) {
    this.units = [...units].sort((a, b) => a.timeIndex - b.timeIndex)
  }

  /** Primeiro índice com `timeIndex >= t` (`units.length` se nenhum). */
  lowerBound(t: number): number {
    let lo = 0
    let hi = this.units.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (this.units[mid].timeIndex < t) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  /** Primeiro índice com `timeIndex > t` (`units.length` se nenhum). */
  upperBound(t: number): number {
    let lo = 0
    let hi = this.units.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (this.units[mid].timeIndex <= t) lo = mid + 1
      else hi = mid
    }
    return lo
  }
}

/**
 * Vizinhos do chunk na linha do tempo dos traduzíveis: `before` cues antes do primeiro e
 * `after` depois do último, excluindo os próprios membros. Linhas anteriores levam a tradução
 * quando conhecida; as posteriores, só a origem. Um array solto é ordenado a cada chamada:
 * quem chama em laço passa um `SortedTimeline`.
 */
export function buildContext(
  timeline: SortedTimeline | readonly HashedUnit[],
  chunk: readonly HashedUnit[],
  known: ReadonlyMap<number, string>,
  window: { before: number; after: number }
): ChunkContext {
  const sorted = timeline instanceof SortedTimeline ? timeline : new SortedTimeline(timeline)
  const byTime = sorted.units
  const members = new Set(chunk.map((u) => u.cueId))
  let first = Infinity
  let last = -Infinity
  for (const u of chunk) {
    if (u.timeIndex < first) first = u.timeIndex
    if (u.timeIndex > last) last = u.timeIndex
  }

  const before: HashedUnit[] = []
  for (let i = sorted.lowerBound(first) - 1; i >= 0 && before.length < window.before; i--)
    if (!members.has(byTime[i].cueId)) before.push(byTime[i])
  before.reverse()
  const after: HashedUnit[] = []
  for (let i = sorted.upperBound(last); i < byTime.length && after.length < window.after; i++)
    if (!members.has(byTime[i].cueId)) after.push(byTime[i])

  return {
    before: before.map((u): ContextLine => {
      const t = known.get(u.cueId)
      return {
        ...contextBase(u),
        ...(t === undefined ? {} : { translation: payloadPlain(t) })
      }
    }),
    after: after.map(contextBase)
  }
}

function contextBase(u: HashedUnit): ContextLine {
  return u.speaker
    ? { cueId: u.cueId, source: u.plain, speaker: u.speaker }
    : { cueId: u.cueId, source: u.plain }
}
