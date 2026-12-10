import {
  formatParsedMappingPath,
  inspectMappingPath,
  inspectMappingPattern,
  MAPPING_PATH_MAX_LENGTH,
  MAPPING_PATTERN_MAX_WILDCARDS,
  mappingPrefixComparisonKey,
  type MappingPathInvalidReason,
  type ParsedMappingPath,
  type ParsedMappingPattern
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
    case 'double_wildcard':
      return 'Path mapping must use a single "*" wildcard instead of "**"'
    case 'wildcard_in_unc_root':
      return 'Path mapping cannot use "*" in a UNC server or share name'
    case 'too_many_wildcards':
      return `Path mapping cannot contain more than ${MAPPING_PATTERN_MAX_WILDCARDS} "*" wildcards`
  }
}

/**
 * Validates and normalizes one side of a path mapping (`from` or `to`).
 * Trims whitespace, rejects relative paths, `..` traversal, `**`, UNC root wildcards
 * and control characters, normalizes separators (`/` for POSIX, `\` for Windows)
 * and strips trailing slashes while preserving roots (`/`, `D:\`, `\\server\share`).
 */
export function normalizeMappingPath(raw: string): string {
  const trimmed = raw.trim()
  const result = inspectMappingPattern(trimmed)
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
  const result = inspectMappingPattern(trimmed)
  if (!result.ok) {
    throw new AppError('INVALID_INPUT', validationErrorMessage(result.reason))
  }
  return mappingPrefixComparisonKey(result.parsed)
}

function matchSegment(
  patternCompare: string,
  inputCompare: string,
  inputOriginal: string
): string[] | null {
  if (!patternCompare.includes('*')) {
    return patternCompare === inputCompare ? [] : null
  }
  if (patternCompare === '*') {
    return [inputOriginal]
  }

  const parts = patternCompare.split('*')
  const prefix = parts[0]
  const suffix = parts[parts.length - 1]
  if (inputCompare.length < prefix.length + suffix.length) return null
  if (!inputCompare.startsWith(prefix) || !inputCompare.endsWith(suffix)) return null

  const source = inputOriginal.length === inputCompare.length ? inputOriginal : inputCompare
  const captures: string[] = []
  let pos = prefix.length
  const end = inputCompare.length - suffix.length

  for (let i = 1; i < parts.length - 1; i++) {
    const found = inputCompare.indexOf(parts[i], pos)
    if (found === -1 || found + parts[i].length > end) return null
    captures.push(source.slice(pos, found))
    pos = found + parts[i].length
  }

  captures.push(source.slice(pos, end))
  return captures
}

interface PatternSpecificity {
  segmentCount: number
  exactSegments: number
  literalChars: number
}

function measureSpecificity(from: ParsedMappingPattern): PatternSpecificity {
  let exactSegments = 0
  let literalChars = 0
  for (const seg of from.compareSegments) {
    if (!seg.includes('*')) {
      exactSegments++
      literalChars += seg.length
    } else {
      for (let i = 0; i < seg.length; i++) {
        if (seg.charCodeAt(i) !== 42 /* '*' */) literalChars++
      }
    }
  }
  return {
    segmentCount: from.compareSegments.length,
    exactSegments,
    literalChars
  }
}

function isMoreSpecific(candidate: PatternSpecificity, best: PatternSpecificity | null): boolean {
  if (!best) return true
  if (candidate.segmentCount !== best.segmentCount) {
    return candidate.segmentCount > best.segmentCount
  }
  if (candidate.exactSegments !== best.exactSegments) {
    return candidate.exactSegments > best.exactSegments
  }
  return candidate.literalChars > best.literalChars
}

function matchPrefixPattern(input: ParsedMappingPath, from: ParsedMappingPattern): string[] | null {
  if (input.rootKey !== from.rootKey) return null
  if (input.compareSegments.length < from.compareSegments.length) return null

  const captures: string[] = []
  for (let i = 0; i < from.compareSegments.length; i++) {
    const segCaptures = matchSegment(
      from.compareSegments[i],
      input.compareSegments[i],
      input.segments[i]
    )
    if (!segCaptures) return null
    for (const c of segCaptures) captures.push(c)
  }
  return captures
}

function expandTargetSegments(to: ParsedMappingPattern, captures: readonly string[]): string[] {
  if (to.wildcardCount === 0) return to.segments

  const out: string[] = []
  let captureIdx = 0
  for (const seg of to.segments) {
    if (!seg.includes('*')) {
      out.push(seg)
      continue
    }
    let expanded = ''
    for (let i = 0; i < seg.length; i++) {
      if (seg.charCodeAt(i) === 42 /* '*' */) {
        expanded += captures[captureIdx++] ?? ''
      } else {
        expanded += seg[i]
      }
    }
    if (expanded !== '') out.push(expanded)
  }
  return out
}

/**
 * Pure prefix-based path translator with zero I/O.
 * Supports `*` wildcards within path segments (preserving matched captures when `to` also
 * contains `*`). Picks the longest matching `from` prefix on segment boundaries, breaking
 * ties in favor of exact segments over wildcard segments, then more literal characters.
 * Windows prefixes match case-insensitively while preserving original casing of captures and
 * remainder; POSIX prefixes match case-sensitively.
 * Returns `path` unchanged when `mappings` is empty or no prefix matches.
 */
export function mapPath(path: string, mappings: readonly PathMapping[]): string {
  if (path === '' || mappings.length === 0) return path

  const inputResult = inspectMappingPath(path)
  if (!inputResult.ok) return path
  const input = inputResult.parsed

  let bestFrom: ParsedMappingPattern | null = null
  let bestTo: ParsedMappingPattern | null = null
  let bestCaptures: string[] = []
  let bestSpec: PatternSpecificity | null = null

  for (const mapping of mappings) {
    const fromResult = inspectMappingPattern(mapping.from.trim())
    const toResult = inspectMappingPattern(mapping.to.trim())
    if (!fromResult.ok || !toResult.ok) continue

    const from = fromResult.parsed
    const to = toResult.parsed
    if (to.wildcardCount > from.wildcardCount) continue

    const captures = matchPrefixPattern(input, from)
    if (!captures) continue

    const spec = measureSpecificity(from)
    if (isMoreSpecific(spec, bestSpec)) {
      bestSpec = spec
      bestFrom = from
      bestTo = to
      bestCaptures = captures
    }
  }

  if (!bestFrom || !bestTo) return path

  const targetSegments = expandTargetSegments(bestTo, bestCaptures)
  const remainder = input.segments.slice(bestFrom.compareSegments.length)
  return formatParsedMappingPath({ ...bestTo, segments: targetSegments }, remainder)
}
