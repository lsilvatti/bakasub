import { isIP } from 'node:net'
import { isAbsolute, join, resolve } from 'node:path'
import type { LogLevel } from '../shared/ipc-contract'
import { ADMIN_TOKEN_MIN_LENGTH } from './http/admin-token'

/** Every path the server writes, all under one data directory (the Docker volume). */
export interface ServerPaths {
  root: string
  database: string
  cache: string
  logs: string
  logFile: string
  bin: string
  migrations: string
}

export interface ServerConfig {
  paths: ServerPaths
  host: string
  port: number
  /** `BAKASUB_ADMIN_TOKEN`: overrides the generated web login token (64+ characters). */
  adminToken: string | null
  /** `BAKASUB_TRUST_PROXY`: reverse proxies (IPs or CIDRs) allowed to set the client IP. */
  trustProxy: string[]
  /** `BAKASUB_ALLOW_SIDECAR_DOWNLOAD`: replaces the desktop's native consent dialog. */
  allowSidecarDownload: boolean
  /** `BAKASUB_LOG_LEVEL`: floor of stdout and the log file until the `logs.level` setting loads. */
  logLevel: Extract<LogLevel, 'info' | 'debug'>
  /** `BAKASUB_MEDIA_DIRS`: the only folders the web UI can browse and pick from. */
  mediaDirs: string[]
  /** `BAKASUB_WEB_DIR`: static build of the renderer served at `/`. */
  webDir: string
}

export const DEFAULT_DATA_DIR = '/data'
export const DEFAULT_HOST = '127.0.0.1'
export const DEFAULT_PORT = 8080
export const DEFAULT_MEDIA_DIRS = ['/media', '/output']

const TRUE = new Set(['1', 'true', 'yes', 'on'])
const FALSE = new Set(['', '0', 'false', 'no', 'off'])

/** Unknown values stop the boot: a typo must not silently mean "no". */
function flag(env: NodeJS.ProcessEnv, name: string): boolean {
  const v = env[name]?.trim().toLowerCase() ?? ''
  if (TRUE.has(v)) return true
  if (FALSE.has(v)) return false
  throw new Error(`${name} inválido: "${env[name]}". Use true ou false.`)
}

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

/** A short fixed token is the weak point of the login: the generated one has 64 characters. */
function adminToken(env: NodeJS.ProcessEnv): string | null {
  const token = env['BAKASUB_ADMIN_TOKEN']?.trim() || null
  if (token && token.length < ADMIN_TOKEN_MIN_LENGTH)
    throw new Error(
      `BAKASUB_ADMIN_TOKEN: o token precisa de pelo menos ${ADMIN_TOKEN_MIN_LENGTH} caracteres. Gere um com: openssl rand -hex 32`
    )
  return token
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

/** Comma-separated absolute folders; `/` is refused (it would open the whole container). */
function mediaDirs(env: NodeJS.ProcessEnv, abs: (p: string) => string): string[] {
  const raw = env['BAKASUB_MEDIA_DIRS']
  const list = (raw?.trim() ? raw.split(',') : DEFAULT_MEDIA_DIRS)
    .map((d) => d.trim())
    .filter(Boolean)
  const dirs = [...new Set(list.map(abs))]
  if (!dirs.length || dirs.includes('/'))
    throw new Error(
      `BAKASUB_MEDIA_DIRS inválido: "${raw}". Use pastas montadas, ex.: /media,/output.`
    )
  return dirs
}

export function serverPaths(dataDir: string, migrations: string): ServerPaths {
  const logs = join(dataDir, 'logs')
  return {
    root: dataDir,
    database: join(dataDir, 'bakasub.db'),
    cache: join(dataDir, 'cache'),
    logs,
    logFile: join(logs, 'main.log'),
    bin: join(dataDir, 'bin'),
    migrations
  }
}

/**
 * Reads the server configuration from the environment. `appRoot` is the folder that holds
 * `drizzle/` (the package root); `BAKASUB_MIGRATIONS_DIR` overrides it.
 */
export function readServerConfig(
  env: NodeJS.ProcessEnv,
  o: { appRoot: string; cwd?: string }
): ServerConfig {
  const cwd = o.cwd ?? process.cwd()
  const abs = (p: string): string => (isAbsolute(p) ? resolve(p) : resolve(cwd, p))
  const dataDir = abs(env['BAKASUB_DATA_DIR']?.trim() || DEFAULT_DATA_DIR)
  const migrations = abs(env['BAKASUB_MIGRATIONS_DIR']?.trim() || join(o.appRoot, 'drizzle'))
  return {
    paths: serverPaths(dataDir, migrations),
    host: env['BAKASUB_HOST']?.trim() || DEFAULT_HOST,
    port: port(env),
    adminToken: adminToken(env),
    trustProxy: trustProxy(env),
    allowSidecarDownload: flag(env, 'BAKASUB_ALLOW_SIDECAR_DOWNLOAD'),
    logLevel: logLevel(env),
    mediaDirs: mediaDirs(env, abs),
    webDir: abs(env['BAKASUB_WEB_DIR']?.trim() || join(o.appRoot, 'out', 'renderer'))
  }
}
