import type { Batch, PreflightEstimate, Range } from '../../shared/ipc-contract'
import type { RepeatKeys } from '../jobs/artifacts'

export interface BatchEstimateItem {
  readonly estimate: PreflightEstimate
  /** Omitted when the file must be billed in full (`memory: 'skip'`, legacy job, or retry). */
  readonly repeats?: RepeatKeys
}

/**
 * Aggregates batch preflight totals locally and deterministically.
 * Files in the same cache group (`cacheGroupKey`) translate sequentially (`jobs/warmup.ts`), so
 * lines sent to the LLM in an earlier file hit the cache in later ones. Each `(group, contextHash)`
 * is billed once; subsequent occurrences count under `repeated` and reduce the file's estimated
 * cost proportionally to their source tokens. Short lines already include the previous line in
 * their hash, matching cache semantics.
 */
export function batchPreflight(
  items: readonly BatchEstimateItem[]
): Omit<NonNullable<Batch['preflight']>, 'awaiting'> {
  const seen = new Map<string, Set<string>>()
  let cost: Range | null = { low: 0, high: 0 }
  let toTranslate = 0
  let repeated = 0
  let approximate = false
  for (const { estimate: e, repeats } of items) {
    const share = repeats ? repeatedShare(repeats, seen) : { lines: 0, tokens: 0 }
    toTranslate += e.lines.toTranslate - share.lines
    repeated += share.lines
    approximate ||= e.approximate
    cost = cost && e.cost ? sum(cost, scale(e.cost, 1 - share.tokens)) : null
  }
  return { toTranslate, repeated, cost, approximate }
}

/** Returns how many lines and what fraction of tokens were already seen in the group, then records the new hashes. */
function repeatedShare(
  r: RepeatKeys,
  seen: Map<string, Set<string>>
): { lines: number; tokens: number } {
  let group = seen.get(r.group)
  if (!group) seen.set(r.group, (group = new Set()))
  let lines = 0
  let dup = 0
  let all = 0
  for (const [i, hash] of r.hashes.entries()) {
    const tokens = r.tokens[i] ?? 0
    all += tokens
    if (group.has(hash)) {
      lines++
      dup += tokens
    }
  }
  for (const hash of r.hashes) group.add(hash)
  if (!lines) return { lines: 0, tokens: 0 }
  // Fall back to line ratio when token counts are zero (e.g. tag-only lines).
  return { lines, tokens: all ? dup / all : lines / r.hashes.length }
}

const scale = (r: Range, f: number): Range => ({ low: r.low * f, high: r.high * f })

function sum(a: Range, b: Range): Range {
  return { low: a.low + b.low, high: a.high + b.high }
}
