import { and, eq, lt, or, sql } from 'drizzle-orm'
import type { Database } from '../init'
import { mediaCache } from '../schema'

/** Raw access to `media_cache`. TTL policy lives in `CachedMediaProvider`. */
export class MediaCacheRepository {
  constructor(private readonly db: Database) {}

  async get(key: string): Promise<{ value: unknown; fetchedAt: number } | null> {
    const [row] = await this.db.select().from(mediaCache).where(eq(mediaCache.key, key))
    return row ? { value: row.value, fetchedAt: row.fetchedAt.getTime() } : null
  }

  async set(key: string, value: unknown, fetchedAt: number): Promise<void> {
    const at = new Date(fetchedAt)
    await this.db
      .insert(mediaCache)
      .values({ key, value, fetchedAt: at })
      .onConflictDoUpdate({ target: mediaCache.key, set: { value, fetchedAt: at } })
  }

  /**
   * Deletes entries matching each literal key prefix (no `LIKE` wildcards) fetched before its
   * cutoff timestamp. Returns the number of deleted rows.
   */
  async deleteStale(rules: readonly { prefix: string; before: number }[]): Promise<number> {
    if (rules.length === 0) return 0
    const rows = await this.db
      .delete(mediaCache)
      .where(
        or(
          ...rules.map((r) =>
            and(
              sql`substr(${mediaCache.key}, 1, ${r.prefix.length}) = ${r.prefix}`,
              lt(mediaCache.fetchedAt, new Date(r.before))
            )
          )
        )
      )
      .returning({ key: mediaCache.key })
    return rows.length
  }
}
