import type { PathMapping } from '../../shared/ipc-contract'
import { AppError } from '../errors'

export const MAX_MAPPING_PATH_LENGTH = 4096

type PathKind = 'posix' | 'win-drive' | 'win-unc'

interface ParsedPath {
  kind: PathKind
  isWindows: boolean
  rootKey: string
  rootDisplay: string
  segments: string[]
  compareSegments: string[]
}

type InspectFailureReason = 'empty' | 'too_long' | 'control_char' | 'not_absolute' | 'traversal'

type InspectResult = { ok: true; parsed: ParsedPath } | { ok: false; reason: InspectFailureReason }

const WIN_DRIVE_RE = /^([A-Za-z]):[\\/](.*)$/
const WIN_UNC_RE = /^\\\\([^\\/]+)[\\/]([^\\/]+)(?:[\\/](.*))?$/

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return true
  }
  return false
}

function parseSegments(rest: string): string[] | null {
  if (rest === '') return []
  const segments: string[] = []
  for (const part of rest.split(/[\\/]+/)) {
    if (part === '' || part === '.') continue
    if (part === '..') return null
    segments.push(part)
  }
  return segments
}

function inspectAbsolutePath(raw: string): InspectResult {
  if (raw.length === 0) return { ok: false, reason: 'empty' }
  if (raw.length > MAX_MAPPING_PATH_LENGTH) return { ok: false, reason: 'too_long' }
  if (hasControlChar(raw)) return { ok: false, reason: 'control_char' }

  const driveMatch = WIN_DRIVE_RE.exec(raw)
  if (driveMatch) {
    const [, drive, rest] = driveMatch
    const segments = parseSegments(rest)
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
    const segments = parseSegments(rest)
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

  if (raw.startsWith('/')) {
    const segments = parseSegments(raw.slice(1))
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

function formatParsedPath(target: ParsedPath, extraSegments: readonly string[] = []): string {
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

function validationErrorMessage(reason: InspectFailureReason): string {
  switch (reason) {
    case 'empty':
      return 'Path mapping must not be empty'
    case 'too_long':
      return `Path mapping exceeds ${MAX_MAPPING_PATH_LENGTH} characters`
    case 'control_char':
      return 'Path mapping must not contain control characters'
    case 'not_absolute':
      return 'Path mapping must be an absolute POSIX or Windows path'
    case 'traversal':
      return 'Path mapping must not contain ".."'
  }
}

/**
 * Validates and normalizes one side of a path mapping (`from` or `to`).
 * Trims whitespace, rejects relative paths, `..` traversal and control characters,
 * normalizes separators (`/` for POSIX, `\` for Windows) and strips trailing slashes
 * while preserving roots (`/`, `D:\`, `\\server\share`).
 */
export function normalizeMappingPath(raw: string): string {
  const trimmed = raw.trim()
  const result = inspectAbsolutePath(trimmed)
  if (!result.ok) {
    throw new AppError('INVALID_INPUT', validationErrorMessage(result.reason))
  }
  return formatParsedPath(result.parsed)
}

/**
 * Canonical comparison key for a mapping `from` prefix:
 * ignores separator style and trailing slashes, and folds case only on Windows paths.
 */
export function mappingPrefixKey(raw: string): string {
  const trimmed = raw.trim()
  const result = inspectAbsolutePath(trimmed)
  if (!result.ok) {
    throw new AppError('INVALID_INPUT', validationErrorMessage(result.reason))
  }
  const { parsed } = result
  // Null byte is forbidden in paths, so it serves as an unambiguous segment delimiter.
  return `${parsed.rootKey}\0${parsed.compareSegments.join('\0')}`
}

function startsWithSegments(input: ParsedPath, prefix: ParsedPath): boolean {
  if (input.rootKey !== prefix.rootKey) return false
  if (input.compareSegments.length < prefix.compareSegments.length) return false
  for (let i = 0; i < prefix.compareSegments.length; i++) {
    if (input.compareSegments[i] !== prefix.compareSegments[i]) return false
  }
  return true
}

/**
 * Pure prefix-based path translator with zero I/O.
 * Picks the longest matching `from` prefix on segment boundaries, normalizing separators
 * and trailing slashes before comparison. Windows prefixes match case-insensitively while
 * preserving the original casing of the unmatched remainder; POSIX prefixes match case-sensitively.
 * Returns `path` unchanged when `mappings` is empty or no prefix matches.
 */
export function mapPath(path: string, mappings: readonly PathMapping[]): string {
  if (path === '' || mappings.length === 0) return path

  const inputResult = inspectAbsolutePath(path)
  if (!inputResult.ok) return path
  const input = inputResult.parsed

  let bestFrom: ParsedPath | null = null
  let bestTo: ParsedPath | null = null
  let bestSegmentCount = -1

  for (const mapping of mappings) {
    const fromResult = inspectAbsolutePath(mapping.from.trim())
    const toResult = inspectAbsolutePath(mapping.to.trim())
    if (!fromResult.ok || !toResult.ok) continue

    const from = fromResult.parsed
    if (!startsWithSegments(input, from)) continue

    if (from.compareSegments.length > bestSegmentCount) {
      bestSegmentCount = from.compareSegments.length
      bestFrom = from
      bestTo = toResult.parsed
    }
  }

  if (!bestFrom || !bestTo) return path

  const remainder = input.segments.slice(bestFrom.compareSegments.length)
  return formatParsedPath(bestTo, remainder)
}
