import { basename } from 'node:path'
import type { JobStatus } from '../../shared/ipc-contract'
import { canonicalLang, mediaScope, promptHash } from '../memory/memory-key'
import type { Artifacts } from './artifacts'
import type { JobSpec } from './job-spec'

/** Subset of `JobRow` required by warmup scheduling. */
export interface WarmupRow {
  readonly id: string
  readonly batchId: string | null
  readonly status: JobStatus
  readonly spec: unknown
  readonly artifacts: unknown
  readonly createdAt: Date
}

/**
 * Cache group key: Job Memory key minus `context_hash` (canonical target language, model,
 * `promptHash`, and media scope). Returns `null` if the job does not participate in warmup
 * (non-translating or `memory: 'skip'`, where waiting for the leader yields no cache hits).
 */
export function cacheGroupKey(spec: unknown): string | null {
  const s = spec as JobSpec | null
  if (!s || (s.kind !== 'translate' && s.kind !== 'pipeline')) return null
  if (s.memory === 'skip') return null
  let lang = s.targetLang
  try {
    lang = canonicalLang(s.targetLang)
  } catch {
    // Invalid tag: translation will fail anyway; group by raw text.
  }
  return [
    lang,
    s.preset.model,
    promptHash(s.preset.glossary, s.preset.prompt),
    mediaScope(s.media?.details)
  ].join('\u0000')
}

type TranslatingSpec = Extract<JobSpec, { kind: 'translate' | 'pipeline' }>

const episodeOf = (spec: unknown): { season: number; episode: number } | undefined =>
  (spec as TranslatingSpec).media?.episode ?? undefined

/** Batch order: season/episode first, then natural filename, then creation time and id. */
function batchOrder(a: WarmupRow, b: WarmupRow): number {
  const ea = episodeOf(a.spec)
  const eb = episodeOf(b.spec)
  if (ea && eb && (ea.season !== eb.season || ea.episode !== eb.episode))
    return ea.season - eb.season || ea.episode - eb.episode
  if (!ea || !eb) {
    const byName = basename((a.spec as JobSpec).source).localeCompare(
      basename((b.spec as JobSpec).source),
      undefined,
      { numeric: true, sensitivity: 'base' }
    )
    if (byName) return byName
  }
  return a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

/** Selects the first file of each cache group in the batch. */
function leaders(batch: readonly WarmupRow[]): {
  keyOf: Map<string, string | null>
  leaderOf: Map<string, WarmupRow>
} {
  const keyOf = new Map<string, string | null>()
  const leaderOf = new Map<string, WarmupRow>()
  for (const r of batch) {
    const key = cacheGroupKey(r.spec)
    keyOf.set(r.id, key)
    if (key === null) continue
    const current = leaderOf.get(key)
    if (!current || batchOrder(r, current) < 0) leaderOf.set(key, r)
  }
  return { keyOf, leaderOf }
}

/** Returns the leader of `row`'s cache group in the batch, or `null` if `row` is ungrouped. */
export function warmupLeader(row: WarmupRow, batch: readonly WarmupRow[]): WarmupRow | null {
  const { keyOf, leaderOf } = leaders(batch.some((r) => r.id === row.id) ? batch : [...batch, row])
  const key = keyOf.get(row.id)
  return key ? (leaderOf.get(key) ?? null) : null
}

/**
 * Returns job IDs held back while their cache group's leader is queued or running and has not
 * yet saved its translation. Any other leader state (terminal or awaiting confirmation) releases
 * the group so followers never stall. Patch retries (`artifacts.patch`) are never held.
 * Runs in a single pass over the batch because computing group keys hashes the prompt.
 */
export function heldForWarmup(batch: readonly WarmupRow[]): Set<string> {
  return heldWith(batch, leaders(batch))
}

/** Same as `heldForWarmup` using precomputed leaders to avoid recomputing prompt hashes. */
function heldWith(batch: readonly WarmupRow[], groups: ReturnType<typeof leaders>): Set<string> {
  const { keyOf, leaderOf } = groups
  const held = new Set<string>()
  for (const r of batch) {
    const key = keyOf.get(r.id)
    if (!r.batchId || !key || (r.artifacts as Artifacts | null)?.patch) continue
    const leader = leaderOf.get(key)!
    if (leader.id === r.id) continue
    if (leader.status !== 'queued' && leader.status !== 'running') continue
    if (!(leader.artifacts as Artifacts | null)?.translate) held.add(r.id)
  }
  return held
}

/** Single-job `heldForWarmup` check; appends `row` if not already present in `batch`. */
export function isHeldForWarmup(row: WarmupRow, batch: readonly WarmupRow[]): boolean {
  const rows = [...batch.filter((r) => r.id !== row.id), row]
  return heldForWarmup(rows).has(row.id)
}

/**
 * Queue slots the group leader may borrow during translation: its own plus one per waiting
 * follower in the same group, capped at `concurrency`. Converted into translation lanes
 * (`translateDocument`, `laneShare`) sharing the same `RateLimiter`. Returns 1 if `row` is
 * ungrouped, not the leader, or has no waiting followers.
 */
export function warmupLaneShare(
  row: WarmupRow,
  batch: readonly WarmupRow[],
  concurrency: number
): number {
  if (!row.batchId || (row.artifacts as Artifacts | null)?.patch) return 1
  const rows = [...batch.filter((r) => r.id !== row.id), row]
  const groups = leaders(rows)
  const key = groups.keyOf.get(row.id)
  if (!key || groups.leaderOf.get(key)?.id !== row.id) return 1
  const byId = new Map(rows.map((r) => [r.id, r]))
  let waiting = 0
  for (const id of heldWith(rows, groups)) {
    const r = byId.get(id)!
    // Count only followers that will actually translate once released; reuse precomputed keys.
    if ((r.status === 'queued' || r.status === 'running') && groups.keyOf.get(id) === key) waiting++
  }
  return Math.max(1, Math.min(Math.floor(concurrency), 1 + waiting))
}
