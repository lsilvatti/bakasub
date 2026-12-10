import { createClient, type Client } from '@libsql/client'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { initDatabase, type Database } from './init'

/** Real SQLite database in a temp file (libsql transactions open a separate connection). Test-only. */
export async function openTestDatabase(): Promise<{ db: Database; client: Client; close(): void }> {
  const dir = mkdtempSync(join(tmpdir(), 'bakasub-test-'))
  const client = createClient({ url: `file:${join(dir, 't.db')}` })
  const db = await initDatabase(client, resolve('drizzle'))
  return {
    db,
    client,
    close() {
      client.close()
      // Windows: libsql may keep the file handle open after close() (EPERM/EBUSY); cleanup is
      // best-effort.
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
      } catch {
        /* ignore */
      }
    }
  }
}
