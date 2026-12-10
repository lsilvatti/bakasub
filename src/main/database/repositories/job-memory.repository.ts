import { and, count, eq, inArray, lt, min, sql } from 'drizzle-orm'
import type { Database } from '../init'
import { jobMemory } from '../schema'

/** Dimensions isolating translations beyond the context hash. Values must be canonicalized (see `memory-key.ts`). */
export interface MemoryKey {
  readonly targetLang: string
  readonly model: string
  readonly promptHash: string
  /** Job media scope (`tmdb:series:123`) or `''` when unidentified. See `mediaScope`. */
  readonly mediaScope: string
}

export interface MemoryEntry {
  readonly contextHash: string
  /** Source payload (including placeholders). */
  readonly sourceText: string
  /** Translated payload (including placeholders). */
  readonly translatedText: string
}

export interface MemoryHit extends MemoryEntry {
  readonly id: number
  readonly updatedAt: Date
  readonly lastUsedAt: Date
}

export interface MemoryStats {
  readonly rows: number
  /** On-disk bytes for the table and its indexes (`dbstat`). */
  readonly bytes: number
  readonly oldestUsedAt: Date | null
}

export type PruneScope = { readonly olderThan: Date } | 'all'

/** Rows per statement: 8 bind params per row stays well under SQLite's variable limit. */
const BATCH = 500

function chunks<T>(xs: readonly T[], size = BATCH): T[][] {
  const out: T[][] = []
  for (let i = 0; i < xs.length; i += size) out.push(xs.slice(i, i + size))
  return out
}

/** SQL data access for Job Memory; validation and retention policy live in the service. */
export class JobMemoryRepository {
  constructor(
    private readonly db: Database,
    private readonly now: () => number = Date.now
  ) {}

  async lookupMany(key: MemoryKey, hashes: readonly string[]): Promise<Map<string, MemoryHit>> {
    const hits = new Map<string, MemoryHit>()
    for (const part of chunks([...new Set(hashes)])) {
      const rows = await this.db
        .select()
        .from(jobMemory)
        .where(
          and(
            eq(jobMemory.targetLang, key.targetLang),
            eq(jobMemory.model, key.model),
            eq(jobMemory.promptHash, key.promptHash),
            eq(jobMemory.mediaScope, key.mediaScope),
            inArray(jobMemory.contextHash, part)
          )
        )
      for (const r of rows) hits.set(r.contextHash, r)
    }
    return hits
  }

  /** Atomically upserts all entries (one transaction per LLM chunk). */
  async upsertMany(key: MemoryKey, entries: readonly MemoryEntry[]): Promise<void> {
    if (entries.length === 0) return
    const at = new Date(this.now())
    await this.db.transaction(async (tx) => {
      for (const part of chunks(entries)) {
        await tx
          .insert(jobMemory)
          .values(part.map((e) => ({ ...e, ...key, updatedAt: at, lastUsedAt: at })))
          .onConflictDoUpdate({
            target: [
              jobMemory.contextHash,
              jobMemory.targetLang,
              jobMemory.model,
              jobMemory.promptHash,
              jobMemory.mediaScope
            ],
            set: {
              sourceText: sql`excluded.source_text`,
              translatedText: sql`excluded.translated_text`,
              updatedAt: at,
              lastUsedAt: at
            }
          })
      }
    })
  }

  /** Updates `lastUsedAt` for cache hits to support age-based pruning. */
  async touch(ids: readonly number[]): Promise<void> {
    if (ids.length === 0) return
    const at = new Date(this.now())
    await this.db.transaction(async (tx) => {
      for (const part of chunks([...new Set(ids)]))
        await tx.update(jobMemory).set({ lastUsedAt: at }).where(inArray(jobMemory.id, part))
    })
  }

  /** Deletes matching entries and reclaims freed pages on disk (`auto_vacuum = INCREMENTAL`). */
  async prune(scope: PruneScope): Promise<{ deleted: number }> {
    const where = scope === 'all' ? undefined : lt(jobMemory.lastUsedAt, scope.olderThan)
    const res = await this.db.delete(jobMemory).where(where)
    // @libsql/client's `execute()` runs a single step, and `incremental_vacuum` frees one page per
    // step. `executeMultiple` uses `sqlite3_exec`, which steps the pragma to completion.
    await this.db.$client.executeMultiple('PRAGMA incremental_vacuum;')
    return { deleted: res.rowsAffected }
  }

  async stats(): Promise<MemoryStats> {
    const [agg] = await this.db
      .select({ rows: count(), oldest: min(jobMemory.lastUsedAt) })
      .from(jobMemory)
    const size = await this.db.get<{ bytes: number | null }>(sql`
      SELECT SUM(pgsize) AS bytes FROM dbstat
      WHERE name IN (SELECT name FROM sqlite_schema WHERE tbl_name = 'job_memory')`)
    return {
      rows: agg.rows,
      bytes: Number(size?.bytes ?? 0),
      oldestUsedAt: agg.oldest ?? null
    }
  }
}
