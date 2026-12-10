import type { HashedUnit } from '../memory/context-hash'
import { planChunks, type ChunkLimits } from './chunker'
import { estimateTokens } from './token-estimate'

/** Minimum chunks per lane; with 1, no chunk would have a translated `before` context. */
export const MIN_CHUNKS_PER_LANE = 2
/** Cut search window as a ± fraction of the ideal segment size. */
export const CUT_WINDOW = 0.25
/** Weight per cached line immediately before a cut (equivalent to 10 s of silence). */
export const CACHED_LINE_BONUS_MS = 10_000
/** Cached lines beyond this do not improve the cut (matches the `before` window size). */
const CACHED_LINES_CAP = 5

/** A lane of chunks ordered chronologically and translated sequentially. */
export type Lane = HashedUnit[][]

export interface LanePlanOptions {
  /** Maximum lane count (`llm.concurrency.perJob` setting). */
  readonly maxLanes: number
  readonly limits: ChunkLimits
  /** Defaults to `MIN_CHUNKS_PER_LANE`. Use 1 only when latency outweighs translated `before` context. */
  readonly minChunksPerLane?: number
}

/**
 * Splits misses into contiguous lanes for parallel translation. Each lane runs sequentially so
 * every chunk carries the previous chunk's translations in `before`; only a lane's head may lack
 * translated `before` context. Cuts are placed where that matters least:
 *
 * 1. `K = min(maxLanes, floor(chunks / 2))`, at least 1.
 * 2. Only "free" cuts that do not increase the total chunk count compared to a sequential plan,
 *    avoiding extra System Prompt + context overhead.
 * 3. The ideal cut divides estimated tokens into K equal parts. Within ±25% of a segment around
 *    it, the highest `gap` (`head.startMs - before.endMs`) plus 10 s per immediately preceding
 *    cached line wins (cached lines already provide translated `before` context). Ties break by
 *    proximity to the ideal cut.
 * 4. If no free cut falls in the window, picks the nearest free cut to the ideal (greedy plan
 *    boundaries are always free). Each segment is then chunked via `planChunks`.
 *
 * When there is no slack (e.g. 400 lines, 40-line chunks), free cuts are restricted to chunk
 * boundaries and lanes may be uneven: cost takes priority over balance.
 */
export function planLanes(misses: readonly HashedUnit[], o: LanePlanOptions): Lane[] {
  const ordered = [...misses].sort((a, b) => a.timeIndex - b.timeIndex)
  if (ordered.length === 0) return []
  const tokens = ordered.map((u) => estimateTokens(u.unit.payload))
  const n = ordered.length
  // suffix[i] = chunk count for [i, n); computed once in O(N) instead of calling countChunks per candidate.
  const suffix = suffixChunks(tokens, o.limits)
  const k = Math.max(
    1,
    Math.min(
      Math.floor(o.maxLanes),
      Math.floor(suffix[0] / Math.max(1, o.minChunksPerLane ?? MIN_CHUNKS_PER_LANE))
    )
  )
  if (k === 1) return [planChunks(ordered, o.limits)]

  // cum[i] = weight before line i (at least 1 per line so empty lines still count).
  const cum = [0]
  for (const t of tokens) cum.push(cum[cum.length - 1] + Math.max(1, t))
  const segment = cum[n] / k

  const cuts: number[] = []
  let prev = 0
  for (let j = 1; j < k; j++) {
    const ideal = segment * j
    // Cut at i starts a new lane at line i, leaving at least 1 line for each remaining lane.
    const lo = prev + 1
    const hi = n - (k - j)
    // prefix[i - prev] = chunk count for [prev, i); O(N) per cut, O(K·N) total.
    const prefix = prefixChunks(tokens, prev, hi, o.limits)
    const rest = suffix[prev]
    const free = (i: number): boolean => prefix[i - prev] + suffix[i] === rest
    const dist = (i: number): number => Math.abs(cum[i] - ideal)

    let best = -1
    let bestScore = -Infinity
    for (let i = lo; i <= hi; i++) {
      if (dist(i) > segment * CUT_WINDOW) continue
      if (!free(i)) continue
      const score = cutScore(ordered[i - 1], ordered[i])
      if (score > bestScore || (score === bestScore && dist(i) < dist(best))) {
        best = i
        bestScore = score
      }
    }
    if (best === -1) best = nearestFree(lo, hi, closest(cum, ideal, lo, hi), free)
    // No free cut leaves lines for the remaining lanes: stop with fewer lanes.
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

/**
 * `out[i]` = `countChunks(tokens, i, n)` for all `i` in `[0, n]`, in O(N). The first greedy chunk
 * starting at `i` ends at `end(i)`, and `end` is non-decreasing with `i` (dropping the leading
 * line never shortens the chunk): two pointers and `out[i] = 1 + out[end(i)]` backwards.
 */
export function suffixChunks(tokens: readonly number[], limits: ChunkLimits): number[] {
  const n = tokens.length
  const ends = new Array<number>(n)
  let end = 0
  let sum = 0
  for (let i = 0; i < n; i++) {
    if (end <= i) {
      end = i
      sum = 0
    }
    // Same rule as countChunks: the first line always fits; subsequent lines while within limits.
    while (
      end < n &&
      (end === i || (end - i < limits.maxLines && sum + tokens[end] <= limits.maxTokens))
    ) {
      sum += tokens[end]
      end++
    }
    ends[i] = end
    sum -= tokens[i]
  }
  const out = new Array<number>(n + 1)
  out[n] = 0
  for (let i = n - 1; i >= 0; i--) out[i] = 1 + out[ends[i]]
  return out
}

/** `out[i - from]` = `countChunks(tokens, from, i)` for all `i` in `[from, to]`, in O(to − from). */
export function prefixChunks(
  tokens: readonly number[],
  from: number,
  to: number,
  limits: ChunkLimits
): number[] {
  const out = [0]
  let chunks = 0
  let lines = 0
  let sum = 0
  for (let i = from; i < to; i++) {
    if (lines > 0 && (lines >= limits.maxLines || sum + tokens[i] > limits.maxTokens)) {
      chunks++
      lines = 0
      sum = 0
    }
    lines++
    sum += tokens[i]
    out.push(chunks + 1)
  }
  return out
}

/**
 * Counts how many chunks `planChunks` would produce for `[from, to)` without allocating arrays.
 * Uses the same boundary rule: closes a chunk at `maxLines` or before exceeding `maxTokens`.
 */
export function countChunks(
  tokens: readonly number[],
  from: number,
  to: number,
  limits: ChunkLimits
): number {
  let chunks = 0
  let lines = 0
  let sum = 0
  for (let i = from; i < to; i++) {
    if (lines > 0 && (lines >= limits.maxLines || sum + tokens[i] > limits.maxTokens)) {
      chunks++
      lines = 0
      sum = 0
    }
    lines++
    sum += tokens[i]
  }
  return lines > 0 ? chunks + 1 : chunks
}

function cutScore(before: HashedUnit, head: HashedUnit): number {
  const gap = head.startMs - before.endMs
  const cached = Math.min(CACHED_LINES_CAP, head.timeIndex - before.timeIndex - 1)
  return gap + cached * CACHED_LINE_BONUS_MS
}

function closest(cum: readonly number[], ideal: number, lo: number, hi: number): number {
  let best = lo
  for (let i = lo; i <= hi; i++)
    if (Math.abs(cum[i] - ideal) < Math.abs(cum[best] - ideal)) best = i
  return best
}

/** Expands outward from `center` to find the first free cut (prefers left on ties). */
function nearestFree(lo: number, hi: number, center: number, free: (i: number) => boolean): number {
  for (let d = 0; center - d >= lo || center + d <= hi; d++) {
    if (center - d >= lo && free(center - d)) return center - d
    if (center + d <= hi && free(center + d)) return center + d
  }
  return -1
}
