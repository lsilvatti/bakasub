import { and, eq, lt, or, sql } from 'drizzle-orm'
import type { Database } from '../init'
import { mediaCache } from '../schema'

/** Acesso cru a `media_cache`. Política de TTL fica no `CachedMediaProvider`. */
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
   * Apaga as entradas de cada prefixo de chave gravadas antes do instante dado (a política de
   * TTL por tipo de chave é de quem chama). Prefixo comparado literalmente, sem `LIKE`.
   * Devolve quantas linhas saíram.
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
