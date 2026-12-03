import { createClient, type Client } from '@libsql/client'
import { pathToFileURL } from 'node:url'
import { logger } from '../logging/logger'
import { initDatabase, type Database } from './init'

export type { Database } from './init'

export interface DatabaseHandle {
  db: Database
  close(): Promise<void>
}

/** Paths come from the host: the desktop's userData or the server's `BAKASUB_DATA_DIR`. */
export async function openDatabase(o: {
  file: string
  migrations: string
}): Promise<DatabaseHandle> {
  const client: Client = createClient({ url: pathToFileURL(o.file).href })

  const db: Database = await initDatabase(client, o.migrations)
  logger.db.info(`database ready at ${o.file}`)

  return {
    db,
    async close() {
      // Checkpoint antes de fechar para não deixar WAL grande/inconsistente.
      try {
        await client.execute('PRAGMA wal_checkpoint(TRUNCATE)')
      } finally {
        client.close()
      }
    }
  }
}
