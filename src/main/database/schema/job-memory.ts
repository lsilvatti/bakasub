import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'

/**
 * Job Memory: continuous translation cache (upserted). See `docs/job-memory.md`.
 * `sourceText`/`translatedText` store marker-encoded payloads (`<gN>`, `<xN/>`, `<br/>`).
 */
export const jobMemory = sqliteTable(
  'job_memory',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    /** SHA-256 of `v1\0prev\0payload` (see `src/main/memory/context-hash.ts`). */
    contextHash: text('context_hash').notNull(),
    /** Canonical BCP-47 tag (`pt-BR` ≠ `pt-PT`). */
    targetLang: text('target_lang').notNull(),
    model: text('model').notNull(),
    /** SHA-256 of prompt rules version + glossary + style (see `promptHash`); never empty on new rows. */
    promptHash: text('prompt_hash').notNull().default(''),
    /**
     * Work-level (not episode-level) media scope frozen on the job: `tmdb:<kind>:<id>`
     * (see `mediaScope`). Empty string when unidentified (or legacy rows); matches only `''`.
     */
    mediaScope: text('media_scope').notNull().default(''),
    sourceText: text('source_text').notNull(),
    translatedText: text('translated_text').notNull(),
    /** Timestamp of the last translation rewrite. */
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    /** Timestamp of the last cache hit or write; used for pruning. */
    lastUsedAt: integer('last_used_at', { mode: 'timestamp_ms' })
      .notNull()
      .default(sql`(unixepoch() * 1000)`)
  },
  (t) => [
    uniqueIndex('job_memory_key_uq').on(
      t.contextHash,
      t.targetLang,
      t.model,
      t.promptHash,
      t.mediaScope
    ),
    index('job_memory_last_used_idx').on(t.lastUsedAt)
  ]
)
