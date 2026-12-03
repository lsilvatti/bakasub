import { isIP } from 'node:net'
import { isAbsolute, join, resolve } from 'node:path'
import type { LogLevel } from '../shared/ipc-contract'
import { normalizeHostName } from './http/allowed-host'

/**
 * Every path the server uses. The layout is fixed: `/data` (database, cache, logs), `/config`
 * (master key, sign-in settings) and the media volumes the person mounts. `--root <dir>` moves
 * it under one folder, for running the server outside the container.
 */
export interface ServerPaths {
  /** The data folder (`/data`). */
  root: string
  database: string
  cache: string
  logs: string
  logFile: string
  bin: string
  /** `/config`: `master_key` and `auth.json`, kept apart from the database they protect. */
  config: string
  migrations: string
}

export interface ServerConfig {
  paths: ServerPaths
  host: string
  port: number
  /** `BAKASUB_TRUST_PROXY`: reverse proxies (IPs or CIDRs) allowed to set the client IP. */
  trustProxy: string[]
  /**
   * `BAKASUB_ALLOWED_HOSTS`: host names accepted in `Host` besides IPs, `localhost`, dotless
   * names and home suffixes (a reverse proxy's domain). Guards against DNS rebinding.
   */
  allowedHosts: string[]
  /** `BAKASUB_LOG_LEVEL`: floor of stdout and the log file until the `logs.level` setting loads. */
  logLevel: Extract<LogLevel, 'info' | 'debug'>
  /**
   * Folders the web UI can browse and pick from. `null` = the volumes mounted in the container
   * (`mounted-volumes.ts`); with `--root`, its `media` and `output` folders.
   */
  mediaDirs: string[] | null
  /** `BAKASUB_WEB_DIR`: static build of the renderer served at `/`. */
  webDir: string
}

export const DEFAULT_HOST = '127.0.0.1'
export const DEFAULT_PORT = 8080

function port(env: NodeJS.ProcessEnv): number {
  const raw = env['BAKASUB_PORT']?.trim()
  if (!raw) return DEFAULT_PORT
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 0 || n > 65_535)
    throw new Error(`BAKASUB_PORT inválido: "${raw}".`)
  return n
}

function logLevel(env: NodeJS.ProcessEnv): ServerConfig['logLevel'] {
  const v = env['BAKASUB_LOG_LEVEL']?.trim().toLowerCase() ?? ''
  if (v === '' || v === 'info') return 'info'
  if (v === 'debug') return 'debug'
  throw new Error(`BAKASUB_LOG_LEVEL inválido: "${env['BAKASUB_LOG_LEVEL']}". Use info ou debug.`)
}

/**
 * Comma-separated IPs or CIDRs (`172.18.0.0/16`) of the reverse proxies in front of the server.
 * Only their `X-Forwarded-For` is believed, so rate limiting sees each client, not the proxy.
 */
function trustProxy(env: NodeJS.ProcessEnv): string[] {
  const raw = env['BAKASUB_TRUST_PROXY'] ?? ''
  const list = raw
    .split(',')
    .map((d) => d.trim())
    .filter(Boolean)
  for (const entry of list) {
    const [ip, bits, extra] = entry.split('/')
    const family = isIP(ip)
    const max = family === 6 ? 128 : 32
    const okBits = bits === undefined || (/^\d+$/.test(bits) && Number(bits) <= max)
    if (!family || !okBits || extra !== undefined)
      throw new Error(
        `BAKASUB_TRUST_PROXY inválido: "${entry}". Use IPs ou CIDRs separados por vírgula, ex.: 172.18.0.0/16.`
      )
  }
  return list
}

/** Comma-separated host names (`bakasub.example.com`), without scheme or port. */
function allowedHosts(env: NodeJS.ProcessEnv): string[] {
  const list = (env['BAKASUB_ALLOWED_HOSTS'] ?? '')
    .split(',')
    .map((h) => h.trim())
    .filter(Boolean)
  return list.map((entry) => {
    const name = normalizeHostName(entry)
    if (!name)
      throw new Error(
        `BAKASUB_ALLOWED_HOSTS inválido: "${entry}". Use nomes de host separados por vírgula, sem porta, ex.: bakasub.example.com.`
      )
    return name
  })
}

export function serverPaths(dataDir: string, configDir: string, migrations: string): ServerPaths {
  const logs = join(dataDir, 'logs')
  return {
    root: dataDir,
    database: join(dataDir, 'bakasub.db'),
    cache: join(dataDir, 'cache'),
    logs,
    logFile: join(logs, 'main.log'),
    bin: join(dataDir, 'bin'),
    config: configDir,
    migrations
  }
}

/**
 * Reads the server configuration. `appRoot` is the folder that holds `drizzle/` (the package
 * root); `BAKASUB_MIGRATIONS_DIR` overrides it. `root` (the `--root` flag) moves `/data`,
 * `/config`, `/media` and `/output` under one folder.
 */
export function readServerConfig(
  env: NodeJS.ProcessEnv,
  o: { appRoot: string; cwd?: string; root?: string | null }
): ServerConfig {
  const cwd = o.cwd ?? process.cwd()
  const abs = (p: string): string => (isAbsolute(p) ? resolve(p) : resolve(cwd, p))
  const root = o.root ? abs(o.root) : null
  const under = (dir: string): string => (root ? join(root, dir) : `/${dir}`)
  const migrations = abs(env['BAKASUB_MIGRATIONS_DIR']?.trim() || join(o.appRoot, 'drizzle'))
  return {
    paths: serverPaths(under('data'), under('config'), migrations),
    host: env['BAKASUB_HOST']?.trim() || DEFAULT_HOST,
    port: port(env),
    trustProxy: trustProxy(env),
    allowedHosts: allowedHosts(env),
    logLevel: logLevel(env),
    mediaDirs: root ? [under('media'), under('output')] : null,
    webDir: abs(env['BAKASUB_WEB_DIR']?.trim() || join(o.appRoot, 'out', 'renderer'))
  }
}
