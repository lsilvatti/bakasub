import {
  inspectIntegrationUrl,
  inspectMappingPattern,
  mappingPrefixComparisonKey,
  mappingPrefixKeyOrNull
} from '@shared/integration-validation'
import type { ArrTagLanguageRule, PathMapping } from '@shared/ipc-contract'

/**
 * Client-side check matching `normalizeIntegrationUrl`: empty is allowed, only `http://` and
 * `https://`, no embedded credentials, query strings, fragments or control characters.
 */
export function normalizeClientUrl(raw: string): { ok: true; normalized: string } | { ok: false } {
  const res = inspectIntegrationUrl(raw)
  return res.ok ? { ok: true, normalized: res.normalized } : { ok: false }
}

export const clientMappingPrefixKey = mappingPrefixKeyOrNull

export type MappingRowError =
  | 'incomplete'
  | 'invalidFrom'
  | 'invalidTo'
  | 'duplicateFrom'
  | 'doubleWildcardFrom'
  | 'doubleWildcardTo'
  | 'unmatchedWildcardTo'

export function validateMappingRows(rows: readonly PathMapping[]): {
  valid: boolean
  rowErrors: (MappingRowError | null)[]
  savable: PathMapping[]
} {
  const rowErrors: (MappingRowError | null)[] = new Array(rows.length).fill(null)
  const savable: PathMapping[] = []
  const seen = new Set<string>()
  let valid = true

  for (let i = 0; i < rows.length; i++) {
    const from = rows[i].from.trim()
    const to = rows[i].to.trim()
    if (from === '' && to === '') continue

    if (from === '' || to === '') {
      rowErrors[i] = 'incomplete'
      valid = false
      continue
    }

    const fromRes = inspectMappingPattern(from)
    if (!fromRes.ok) {
      rowErrors[i] = fromRes.reason === 'double_wildcard' ? 'doubleWildcardFrom' : 'invalidFrom'
      valid = false
      continue
    }

    const toRes = inspectMappingPattern(to)
    if (!toRes.ok) {
      rowErrors[i] = toRes.reason === 'double_wildcard' ? 'doubleWildcardTo' : 'invalidTo'
      valid = false
      continue
    }

    if (toRes.parsed.wildcardCount > fromRes.parsed.wildcardCount) {
      rowErrors[i] = 'unmatchedWildcardTo'
      valid = false
      continue
    }

    const fromKey = mappingPrefixComparisonKey(fromRes.parsed)
    if (seen.has(fromKey)) {
      rowErrors[i] = 'duplicateFrom'
      valid = false
      continue
    }

    seen.add(fromKey)
    savable.push({ from, to })
  }

  return { valid, rowErrors, savable }
}

export function sameMappings(a: readonly PathMapping[], b: readonly PathMapping[]): boolean {
  if (a.length !== b.length) return false
  return a.every((row, i) => row.from === b[i].from && row.to === b[i].to)
}

export interface ArrTagRuleDraft {
  tagId: number | null
  tagLabel: string
  targetLang: string
}

export type TagRuleRowError = 'incomplete' | 'duplicateTag' | 'notFavorite'

export function validateTagRuleRows(
  rows: readonly ArrTagRuleDraft[],
  favoriteLangs: readonly string[]
): {
  valid: boolean
  rowErrors: (TagRuleRowError | null)[]
  savable: ArrTagLanguageRule[]
} {
  const rowErrors: (TagRuleRowError | null)[] = new Array(rows.length).fill(null)
  const savable: ArrTagLanguageRule[] = []
  const seenTags = new Set<number>()
  const favorites = new Set(favoriteLangs)
  let valid = true

  for (let i = 0; i < rows.length; i++) {
    const { tagId, tagLabel, targetLang } = rows[i]
    const cleanLang = targetLang.trim()
    if (tagId === null && cleanLang === '') continue

    if (tagId === null || cleanLang === '') {
      rowErrors[i] = 'incomplete'
      valid = false
      continue
    }

    if (seenTags.has(tagId)) {
      rowErrors[i] = 'duplicateTag'
      valid = false
      continue
    }

    if (!favorites.has(cleanLang)) {
      rowErrors[i] = 'notFavorite'
      valid = false
      continue
    }

    seenTags.add(tagId)
    const cleanLabel = tagLabel.trim()
    savable.push({
      tagId,
      ...(cleanLabel ? { tagLabel: cleanLabel } : {}),
      targetLang: cleanLang
    })
  }

  return { valid, rowErrors, savable }
}

export function sameTagRules(
  a: readonly ArrTagLanguageRule[],
  b: readonly ArrTagLanguageRule[]
): boolean {
  if (a.length !== b.length) return false
  return a.every((row, i) => row.tagId === b[i].tagId && row.targetLang === b[i].targetLang)
}
