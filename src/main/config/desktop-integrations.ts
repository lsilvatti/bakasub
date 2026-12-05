/** Env var that enables media-server integrations (Jellyfin, Bazarr, Sonarr, Radarr) on Desktop. */
export const DESKTOP_INTEGRATIONS_ENV = 'BAKASUB_ENABLE_INTEGRATIONS'

const TRUTHY = new Set(['1', 'true', 'yes', 'on'])

/**
 * Desktop integrations are disabled by default behind a developer feature flag until ready for release.
 * Developers enable them locally with `BAKASUB_ENABLE_INTEGRATIONS=1` (or `true`).
 * Pure: no `electron` import, so it is testable in Node.
 */
export function resolveDesktopIntegrationsEnabled(
  env: Readonly<Record<string, string | undefined>> = process.env
): boolean {
  const raw = env[DESKTOP_INTEGRATIONS_ENV]?.trim().toLowerCase()
  return raw !== undefined && TRUTHY.has(raw)
}
