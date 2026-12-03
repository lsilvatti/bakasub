import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { logger } from '../main/logging/logger'
import { bootServer, type RunningServer } from './boot'
import { readServerConfig } from './config'

/*
 * Entry point of the headless server (`node out/server/index.mjs`). Built next to the desktop
 * bundles; the package root (`drizzle/`, `package.json`) is two levels up.
 *
 * `--root <dir>` puts `data/`, `config/`, `media/` and `output/` under one folder, to run it
 * outside the container (`npm run dev:web`).
 */
const appRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const version = (
  JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8')) as { version: string }
).version

process.on('uncaughtException', (err) => logger.app.error('uncaught exception', err))
process.on('unhandledRejection', (err) => logger.app.error('unhandled rejection', err))

let server: RunningServer | null = null
let stopping = false

// SIGTERM (docker stop) and SIGINT (Ctrl+C) go through the ShutdownCoordinator: HTTP closes,
// jobs abort with their child processes, the database checkpoints its WAL. A second signal
// forces the exit.
for (const sig of ['SIGINT', 'SIGTERM'] as const) {
  process.on(sig, () => {
    if (stopping) {
      logger.app.warn(`received ${sig} again: forcing exit`)
      process.exit(1)
    }
    stopping = true
    logger.app.info(`received ${sig}`)
    // Still booting: the boot path below closes what it opened once it returns.
    if (server) void server.close().finally(() => process.exit(0))
  })
}

try {
  const config = readServerConfig(process.env, { appRoot, root: rootFlag(process.argv) })
  server = await bootServer({ config, version })
  if (stopping) {
    await server.close()
    process.exit(0)
  }
} catch (err) {
  logger.app.error('startup failed', err)
  process.exit(1)
}

function rootFlag(argv: string[]): string | null {
  const i = argv.indexOf('--root')
  if (i === -1) return null
  const dir = argv[i + 1]
  if (!dir || dir.startsWith('--')) throw new Error('--root precisa de uma pasta: --root ./local')
  return dir
}
