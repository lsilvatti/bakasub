import type { PathMapping } from '@shared/ipc-contract'

const MAX_URL_LENGTH = 2048
const MAX_MAPPING_PATH_LENGTH = 4096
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
 * Client-side check matching `normalizeIntegrationUrl`: empty is allowed, only `http://` and
 * `https://`, no embedded credentials, query strings, fragments or control characters.
 */
export function normalizeClientUrl(raw: string): { ok: true; normalized: string } | { ok: false } {
  const trimmed = raw.trim()
  if (trimmed === '') return { ok: true, normalized: '' }
  if (trimmed.length > MAX_URL_LENGTH || hasControlChar(trimmed)) return { ok: false }
  if (!/^https?:\/\//i.test(trimmed)) return { ok: false }
  const afterScheme = trimmed.slice(trimmed.indexOf('://') + 3)
  const authority = afterScheme.split(/[/?#]/, 1)[0]
  if (!authority || authority.includes('@')) return { ok: false }

  try {
    const parsed = new URL(trimmed)
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return { ok: false }
    if (parsed.username !== '' || parsed.password !== '' || !parsed.hostname) return { ok: false }
    if (parsed.search !== '' || parsed.hash !== '') return { ok: false }
    return { ok: true, normalized: parsed.origin + parsed.pathname.replace(/\/+$/, '') }
  } catch {
    return { ok: false }
  }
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

export function clientMappingPrefixKey(raw: string): string | null {
  const trimmed = raw.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_MAPPING_PATH_LENGTH || hasControlChar(trimmed)) {
    return null
  }

  const drive = WIN_DRIVE_RE.exec(trimmed)
  if (drive) {
    const segs = parseSegments(drive[2])
    if (!segs) return null
    return `${drive[1].toLowerCase()}:\0${segs.map((s) => s.toLowerCase()).join('\0')}`
  }

  const unc = WIN_UNC_RE.exec(trimmed)
  if (unc) {
    const [, server, share, rest = ''] = unc
    if (server === '.' || server === '..' || share === '.' || share === '..') return null
    const segs = parseSegments(rest)
    if (!segs) return null
    return `//${server.toLowerCase()}/${share.toLowerCase()}\0${segs.map((s) => s.toLowerCase()).join('\0')}`
  }

  if (trimmed.startsWith('/')) {
    const segs = parseSegments(trimmed.slice(1))
    if (!segs) return null
    return `/\0${segs.join('\0')}`
  }

  return null
}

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
