export const INTEGRATION_URL_MAX_LENGTH = 2048
export const MAPPING_PATH_MAX_LENGTH = 4096
export const MAPPING_PATTERN_MAX_WILDCARDS = 16

export type IntegrationUrlInvalidReason =
  'too_long' | 'control_char' | 'scheme' | 'credentials' | 'query_or_fragment' | 'invalid'

export type IntegrationUrlCheck =
  { ok: true; normalized: string } | { ok: false; reason: IntegrationUrlInvalidReason }

export type PathKind = 'posix' | 'win-drive' | 'win-unc'

export interface ParsedMappingPath {
  kind: PathKind
  isWindows: boolean
  rootKey: string
  rootDisplay: string
  segments: string[]
  compareSegments: string[]
}

export interface ParsedMappingPattern extends ParsedMappingPath {
  wildcardCount: number
}

export type MappingPathInvalidReason =
  | 'empty'
  | 'too_long'
  | 'control_char'
  | 'not_absolute'
  | 'traversal'
  | 'ambiguous_unc'
  | 'double_wildcard'
  | 'wildcard_in_unc_root'
  | 'too_many_wildcards'

export type InspectMappingPathResult =
  { ok: true; parsed: ParsedMappingPath } | { ok: false; reason: MappingPathInvalidReason }

export type InspectMappingPatternResult =
  { ok: true; parsed: ParsedMappingPattern } | { ok: false; reason: MappingPathInvalidReason }

const WIN_DRIVE_RE = /^([A-Za-z]):[\\/](.*)$/
const WIN_UNC_RE = /^\\\\([^\\/]+)[\\/]([^\\/]+)(?:[\\/](.*))?$/

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

/**
 * Validates and normalizes an integration base URL:
 * - empty/whitespace-only string becomes `''` (unconfigured);
 * - only `http:` and `https:` are accepted;
 * - embedded credentials (`user:pass@`, `user@`, `:@`), query strings, fragments and control characters are rejected;
 * - trailing slashes are stripped.
 */
export function inspectIntegrationUrl(raw: string): IntegrationUrlCheck {
  const trimmed = raw.trim()
  if (trimmed === '') return { ok: true, normalized: '' }
  if (trimmed.length > INTEGRATION_URL_MAX_LENGTH) return { ok: false, reason: 'too_long' }
  if (hasControlChar(trimmed)) return { ok: false, reason: 'control_char' }
  if (!/^https?:\/\//i.test(trimmed)) return { ok: false, reason: 'scheme' }

  const afterScheme = trimmed.slice(trimmed.indexOf('://') + 3)
  const authority = afterScheme.split(/[/?#]/, 1)[0]
  if (!authority || authority.includes('@')) return { ok: false, reason: 'credentials' }

  let parsed: URL
  try {
    parsed = new URL(trimmed)
  } catch {
    return { ok: false, reason: 'invalid' }
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, reason: 'scheme' }
  }
  if (parsed.username !== '' || parsed.password !== '' || !parsed.hostname) {
    return { ok: false, reason: 'credentials' }
  }
  if (parsed.search !== '' || parsed.hash !== '') {
    return { ok: false, reason: 'query_or_fragment' }
  }

  return { ok: true, normalized: parsed.origin + parsed.pathname.replace(/\/+$/, '') }
}

function parsePathSegments(rest: string): string[] | null {
  if (rest === '') return []
  const segments: string[] = []
  for (const part of rest.split(/[\\/]+/)) {
    if (part === '' || part === '.') continue
    if (part === '..') return null
    segments.push(part)
  }
  return segments
}

export function inspectMappingPath(raw: string): InspectMappingPathResult {
  if (raw.length === 0) return { ok: false, reason: 'empty' }
  if (raw.length > MAPPING_PATH_MAX_LENGTH) return { ok: false, reason: 'too_long' }
  if (hasControlChar(raw)) return { ok: false, reason: 'control_char' }

  const driveMatch = WIN_DRIVE_RE.exec(raw)
  if (driveMatch) {
    const [, drive, rest] = driveMatch
    const segments = parsePathSegments(rest)
    if (!segments) return { ok: false, reason: 'traversal' }
    return {
      ok: true,
      parsed: {
        kind: 'win-drive',
        isWindows: true,
        rootKey: `${drive.toLowerCase()}:`,
        rootDisplay: `${drive}:\\`,
        segments,
        compareSegments: segments.map((s) => s.toLowerCase())
      }
    }
  }

  const uncMatch = WIN_UNC_RE.exec(raw)
  if (uncMatch) {
    const [, server, share, rest = ''] = uncMatch
    if (server === '.' || server === '..' || share === '.' || share === '..') {
      return { ok: false, reason: 'traversal' }
    }
    const segments = parsePathSegments(rest)
    if (!segments) return { ok: false, reason: 'traversal' }
    return {
      ok: true,
      parsed: {
        kind: 'win-unc',
        isWindows: true,
        rootKey: `//${server.toLowerCase()}/${share.toLowerCase()}`,
        rootDisplay: `\\\\${server}\\${share}`,
        segments,
        compareSegments: segments.map((s) => s.toLowerCase())
      }
    }
  }

  // `//server/share` is neither a valid POSIX root nor a backslash UNC path; collapsing it to
  // `/server/share` would silently point at a different location.
  if (/^\/\/[^\\/]/.test(raw)) return { ok: false, reason: 'ambiguous_unc' }

  if (raw.startsWith('/')) {
    const segments = parsePathSegments(raw.slice(1))
    if (!segments) return { ok: false, reason: 'traversal' }
    return {
      ok: true,
      parsed: {
        kind: 'posix',
        isWindows: false,
        rootKey: '/',
        rootDisplay: '/',
        segments,
        compareSegments: segments
      }
    }
  }

  return { ok: false, reason: 'not_absolute' }
}

export function formatParsedMappingPath(
  target: ParsedMappingPath,
  extraSegments: readonly string[] = []
): string {
  const all = extraSegments.length === 0 ? target.segments : [...target.segments, ...extraSegments]
  switch (target.kind) {
    case 'posix':
      return '/' + all.join('/')
    case 'win-drive':
      return target.rootDisplay + all.join('\\')
    case 'win-unc':
      return all.length === 0 ? target.rootDisplay : `${target.rootDisplay}\\${all.join('\\')}`
  }
}

export function mappingPrefixComparisonKey(parsed: ParsedMappingPath): string {
  // Null byte is forbidden in paths, so it serves as an unambiguous segment delimiter.
  return `${parsed.rootKey}\0${parsed.compareSegments.join('\0')}`
}

/**
 * Parses and validates a mapping pattern (`from` or `to`), allowing `*` wildcards
 * within path segments while rejecting `**`, UNC root wildcards, and excessive wildcards.
 */
export function inspectMappingPattern(raw: string): InspectMappingPatternResult {
  const base = inspectMappingPath(raw)
  if (!base.ok) return base

  const { parsed } = base
  if (parsed.kind === 'win-unc' && parsed.rootDisplay.includes('*')) {
    return { ok: false, reason: 'wildcard_in_unc_root' }
  }

  let wildcardCount = 0
  for (const segment of parsed.segments) {
    if (segment.includes('**')) {
      return { ok: false, reason: 'double_wildcard' }
    }
    for (let i = 0; i < segment.length; i++) {
      if (segment.charCodeAt(i) === 42 /* '*' */) wildcardCount++
    }
  }

  if (wildcardCount > MAPPING_PATTERN_MAX_WILDCARDS) {
    return { ok: false, reason: 'too_many_wildcards' }
  }

  return { ok: true, parsed: { ...parsed, wildcardCount } }
}

/**
 * Returns the canonical prefix comparison key or `null` when invalid (for client-side validation).
 */
export function mappingPrefixKeyOrNull(raw: string): string | null {
  const result = inspectMappingPattern(raw.trim())
  return result.ok ? mappingPrefixComparisonKey(result.parsed) : null
}
