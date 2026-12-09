import {
  formatParsedMappingPath,
  inspectMappingPath,
  MAPPING_PATH_MAX_LENGTH,
  mappingPrefixComparisonKey,
  type MappingPathInvalidReason,
  type ParsedMappingPath
} from '../../shared/integration-validation'
import type { PathMapping } from '../../shared/ipc-contract'
import { AppError } from '../errors'

export const MAX_MAPPING_PATH_LENGTH = MAPPING_PATH_MAX_LENGTH

function validationErrorMessage(reason: MappingPathInvalidReason): string {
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
    case 'ambiguous_unc':
      return 'Path mapping starting with "//" is ambiguous; use "\\\\server\\share" for UNC or a single "/" for POSIX'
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
  const result = inspectMappingPath(trimmed)
  if (!result.ok) {
    throw new AppError('INVALID_INPUT', validationErrorMessage(result.reason))
  }
  return formatParsedMappingPath(result.parsed)
}

/**
 * Canonical comparison key for a mapping `from` prefix:
 * ignores separator style and trailing slashes, and folds case only on Windows paths.
 */
export function mappingPrefixKey(raw: string): string {
  const trimmed = raw.trim()
  const result = inspectMappingPath(trimmed)
  if (!result.ok) {
    throw new AppError('INVALID_INPUT', validationErrorMessage(result.reason))
  }
  return mappingPrefixComparisonKey(result.parsed)
}

function startsWithSegments(input: ParsedMappingPath, prefix: ParsedMappingPath): boolean {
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

  const inputResult = inspectMappingPath(path)
  if (!inputResult.ok) return path
  const input = inputResult.parsed

  let bestFrom: ParsedMappingPath | null = null
  let bestTo: ParsedMappingPath | null = null
  let bestSegmentCount = -1

  for (const mapping of mappings) {
    const fromResult = inspectMappingPath(mapping.from.trim())
    const toResult = inspectMappingPath(mapping.to.trim())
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
  return formatParsedMappingPath(bestTo, remainder)
}
