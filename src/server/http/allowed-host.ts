import { isIP } from 'node:net'

/**
 * Host allowlist against DNS rebinding. A page on `evil.example` that re-points its name at this
 * server sends `Host: evil.example`, and its `Origin` matches, so the same-origin check alone
 * passes. Only names an attacker cannot publish in public DNS get through:
 *
 * - IP literals (v4, v6 in brackets) and `localhost`;
 * - names without a dot (`nas`) and the home suffixes `.local`, `.lan`, `.home.arpa`, `.internal`;
 * - the names in `BAKASUB_ALLOWED_HOSTS` (a reverse proxy's domain), matched exactly.
 */
const HOME_SUFFIXES = ['.local', '.lan', '.home.arpa', '.internal']
const NAME = /^[a-z0-9-]+(\.[a-z0-9-]+)*$/

/** Lowercase host name, trailing dot dropped; `null` when it is not a host name. */
export function normalizeHostName(raw: string): string | null {
  const name = raw.trim().toLowerCase().replace(/\.$/, '')
  return NAME.test(name) ? name : null
}

/**
 * The host of a `Host` header value, without the port: `[::1]:8080` → `::1`,
 * `nas:8080` → `nas`. `null` when the value is malformed.
 */
export function hostOf(header: string | undefined): string | null {
  const value = header?.trim()
  if (!value) return null
  const bracketed = /^\[([0-9a-f:.]+)\](?::\d{1,5})?$/i.exec(value)
  if (bracketed) return isIP(bracketed[1]) === 6 ? bracketed[1].toLowerCase() : null
  const match = /^([^:]+)(?::\d{1,5})?$/.exec(value)
  if (!match) return null
  if (isIP(match[1]) === 4) return match[1]
  return normalizeHostName(match[1])
}

export type HostPolicy = (header: string | undefined) => boolean

export function createHostPolicy(extra: readonly string[] = []): HostPolicy {
  const allowed = new Set(extra.map((h) => normalizeHostName(h)).filter((h) => h !== null))
  return (header) => {
    const host = hostOf(header)
    if (!host) return false
    if (isIP(host)) return true
    if (host === 'localhost' || !host.includes('.')) return true
    if (HOME_SUFFIXES.some((suffix) => host.endsWith(suffix))) return true
    return allowed.has(host)
  }
}
