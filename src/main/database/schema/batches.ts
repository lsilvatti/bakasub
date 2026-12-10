import { sql } from 'drizzle-orm'
import { integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type { BatchKind } from '../../../shared/ipc-contract'

/** Groups independent jobs created together (folder or multi-file); does not execute work itself. */
export const batches = sqliteTable('batches', {
  id: text('id').primaryKey(),
  /** Empty string for unnamed multi-file batches; display label is formatted at read time in the user's language. */
  name: text('name').notNull(),
  kind: text('kind').$type<BatchKind>().notNull(),
  /** Source folder for folder batches, or `null` for loose files. */
  root: text('root'),
  /** Frozen shared options (preset, languages, output directory, etc.). */
  options: text('options', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`)
})
