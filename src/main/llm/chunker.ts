import type { HashedUnit } from '../memory/context-hash'
import { estimateTokens } from './token-estimate'

export interface ChunkLimits {
  /** Default: 40. */
  readonly maxLines: number
  /** Estimated token budget for `<target>`. Default: 2000. */
  readonly maxTokens: number
}

export const DEFAULT_CHUNK_LIMITS: ChunkLimits = { maxLines: 40, maxTokens: 2000 }
export const DEFAULT_CONTEXT_WINDOW = { before: 5, after: 2 } as const

/**
 * Greedily groups cache misses into sequential chunks ordered by `timeIndex`. Closes a chunk
 * at `maxLines` or before exceeding `maxTokens` (a single line exceeding `maxTokens` goes alone).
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
  /** Plain source text without inline markers. */
  readonly source: string
  /** Plain text of an already known translation (from cache or a prior chunk). */
  readonly translation?: string
  readonly speaker?: string
}

export interface ChunkContext {
  readonly before: readonly ContextLine[]
  readonly after: readonly ContextLine[]
}

/** Strips inline markers from a payload and replaces `<br/>` with spaces. */
export function payloadPlain(payload: string): string {
  return payload
    .replace(/<br\/>/g, ' ')
    .replace(/<\/?g[1-9]\d*>|<x[1-9]\d*\/>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/**
 * Pre-sorted timeline of translatable cues (sorted once per job) so `buildContext` runs in
 * O(log N + window) per chunk/repair instead of cloning and sorting every time.
 */
export class SortedTimeline {
  readonly units: readonly HashedUnit[]

  constructor(units: readonly HashedUnit[]) {
    this.units = [...units].sort((a, b) => a.timeIndex - b.timeIndex)
  }

  /** First index with `timeIndex >= t`, or `units.length`. */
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

  /** First index with `timeIndex > t`, or `units.length`. */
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
 * Collects surrounding cues (`before` preceding the first, `after` following the last),
 * excluding chunk members. Preceding cues include known translations; following cues include
 * source only. Pass a `SortedTimeline` when calling in a loop to avoid re-sorting.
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
