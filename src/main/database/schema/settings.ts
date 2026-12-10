import { sql } from 'drizzle-orm'
import { blob, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

/**
 * Non-sensitive app settings. `value` is JSON validated against `SETTINGS_SCHEMA`
 * (`src/main/settings/settings-schema.ts`).
 */
export const settings = sqliteTable('settings', {
  key: text('key').primaryKey(),
  value: text('value', { mode: 'json' }).$type<unknown>().notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`)
})

/**
 * Encrypted secrets (AES-256-GCM envelope). Kept separate from `settings` so settings queries
 * never leak sensitive material to logs or IPC.
 */
export const secrets = sqliteTable('secrets', {
  key: text('key').primaryKey(),
  ciphertext: blob('ciphertext', { mode: 'buffer' }).notNull(),
  iv: blob('iv', { mode: 'buffer' }).notNull(),
  tag: blob('tag', { mode: 'buffer' }).notNull(),
  /** Master key version used for encryption; enables future key rotation. */
  keyVersion: integer('key_version').notNull(),
  updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`)
})

/** Vault master keys, wrapped by `safeStorage` (`os`) or stored raw (`none`). */
export const vaultKeys = sqliteTable('vault_keys', {
  version: integer('version').primaryKey(),
  wrapped: blob('wrapped', { mode: 'buffer' }).notNull(),
  protection: text('protection', { enum: ['os', 'none'] }).notNull(),
  createdAt: integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .default(sql`(unixepoch() * 1000)`)
})
