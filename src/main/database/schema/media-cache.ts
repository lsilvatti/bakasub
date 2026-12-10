import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

/**
 * Normalized media-context provider (TMDB) responses. Key encodes the request
 * (`tmdb:search:<q>`, `tmdb:movie:<id>`, `tmdb:tv:<id>`, `tmdb:episode:<id>:<s>:<e>`).
 * TTL is enforced on read; expired entries are still served when offline.
 */
export const mediaCache = sqliteTable('media_cache', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).$type<unknown>().notNull(),
  fetchedAt: integer('fetched_at', { mode: 'timestamp_ms' }).notNull()
})
