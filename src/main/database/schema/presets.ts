import { sql } from 'drizzle-orm'
import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { GlossaryEntry, MediaType } from '../../../shared/ipc-contract'

/** Custom presets only. Built-in presets live in `src/main/presets/builtin-presets.ts` and are never stored here. */
export const presets = sqliteTable('presets', {
  id: text('id').primaryKey(),
  name: text('name').notNull().unique(),
  mediaType: text('media_type').$type<MediaType>().notNull(),
  temperature: real('temperature').notNull(),
  /** Style guidance injected into the System Prompt. */
  prompt: text('prompt').notNull(),
  glossary: text('glossary', { mode: 'json' })
    .$type<GlossaryEntry[]>()
    .notNull()
    .default(sql`'[]'`),
  /** Source preset ID when duplicated. */
  copiedFrom: text('copied_from'),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`)
})
