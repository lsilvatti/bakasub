import { inspectIntegrationUrl, mappingPrefixKeyOrNull } from '@shared/integration-validation'
import type { PathMapping } from '@shared/ipc-contract'

/**
 * Client-side check matching `normalizeIntegrationUrl`: empty is allowed, only `http://` and
 * `https://`, no embedded credentials, query strings, fragments or control characters.
 */
export function normalizeClientUrl(raw: string): { ok: true; normalized: string } | { ok: false } {
  const res = inspectIntegrationUrl(raw)
  return res.ok ? { ok: true, normalized: res.normalized } : { ok: false }
}

export const clientMappingPrefixKey = mappingPrefixKeyOrNull

export type MappingRowError = 'incomplete' | 'invalidFrom' | 'invalidTo' | 'duplicateFrom'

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

    const fromKey = clientMappingPrefixKey(from)
    if (fromKey === null) {
      rowErrors[i] = 'invalidFrom'
      valid = false
      continue
    }

    if (clientMappingPrefixKey(to) === null) {
      rowErrors[i] = 'invalidTo'
      valid = false
      continue
    }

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
