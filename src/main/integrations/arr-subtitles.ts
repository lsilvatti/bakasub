import type { Dirent } from 'node:fs'
import { readdir as fsReaddir } from 'node:fs/promises'
import { posix, win32 } from 'node:path'
import type {
  LibraryItemWarning,
  LibrarySubtitle,
  SubtitleTextFormat
} from '../../shared/ipc-contract'
import { logger, type ScopedLogger } from '../logging/logger'
import { canonicalTag, toBcp47 } from '../media/languages'

const SUBTITLE_EXTENSIONS: ReadonlySet<string> = new Set(['.srt', '.ass', '.ssa', '.vtt'])

const IGNORED_LANG_TOKENS = new Set(['', 'und', 'mul', 'zxx', 'mis'])
const LANG_TOKEN_RE = /^[a-z]{2,3}(?:[-_][a-z0-9]{2,8})*$/i
const TRACK_INDEX_RE = /^\d{1,2}$/
const KNOWN_DISPLAY = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' })

export interface ParsedLooseSubtitle {
  format: SubtitleTextFormat
  language: string | null
  forced: boolean
  sdh: boolean
}

export interface ArrEmbeddedSubtitleDetail {
  language: string
  forced: boolean
  sdh: boolean
}

export type ReaddirEntry = Dirent | string
export type ReaddirFn = (dir: string) => Promise<readonly ReaddirEntry[]>

interface CachedDirEntry {
  name: string
  lower: string
}

type DirScanResult =
  | { status: 'ok'; entries: readonly CachedDirEntry[] }
  | { status: 'missing' }
  | { status: 'unreadable'; path: string }

function isWindowsPath(p: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(p) || p.startsWith('\\\\')
}

function pathOps(p: string): typeof posix {
  return isWindowsPath(p) ? win32 : posix
}

function dirCacheKey(dir: string): string {
  const cleaned = dir.replace(/[\\/]+$/, '') || dir
  return isWindowsPath(dir) ? cleaned.toLowerCase() : cleaned
}

/** Case-insensitive on Windows paths, exact match on POSIX (where `Sub.srt` and `sub.srt` differ). */
export function hasFile(
  entries: readonly CachedDirEntry[],
  fileName: string,
  caseInsensitive: boolean
): boolean {
  if (!caseInsensitive) return entries.some((e) => e.name === fileName)
  const lower = fileName.toLowerCase()
  return entries.some((e) => e.lower === lower)
}

function isErrnoCode(err: unknown, codes: readonly string[]): boolean {
  if (!err || typeof err !== 'object' || !('code' in err)) return false
  const code = (err as { code?: unknown }).code
  return typeof code === 'string' && codes.includes(code)
}

/**
 * Normalizes a filename language token (ISO 639-1, ISO 639-2, `pob`, `pt_BR`, `es-419`,
 * `zh-Hans`, etc.) into a canonical BCP-47 tag, or `null` if the token is not a known language.
 */
export function normalizeSubtitleLangToken(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  const lower = trimmed.toLowerCase()
  if (IGNORED_LANG_TOKENS.has(lower)) return null

  const exactIso = toBcp47(lower)
  if (exactIso) return exactIso

  if (!LANG_TOKEN_RE.test(trimmed)) return null
  const hyphenated = trimmed.replace(/_/g, '-')
  const parts = hyphenated.split('-')
  const primaryLower = parts[0].toLowerCase()

  const mappedPrimary = toBcp47(primaryLower)
  if (mappedPrimary) {
    if (parts.length === 1) return mappedPrimary
    const rest = parts.slice(1).join('-')
    return canonicalTag(`${mappedPrimary.split('-')[0]}-${rest}`) ?? null
  }

  if (!KNOWN_DISPLAY.of(primaryLower)) return null
  return canonicalTag(hyphenated) ?? null
}

/**
 * Parses a loose subtitle filename against the video base name (`<base>.<lang>[.forced|.sdh].ext`
 * or `<base>[.forced|.sdh].ext` without language). Returns `null` when the file does not belong
 * to `videoBase` or carries unrecognized suffix tokens.
 */
export function parseLooseSubtitleFilename(
  fileName: string,
  videoBase: string
): ParsedLooseSubtitle | null {
  const dotIdx = fileName.lastIndexOf('.')
  if (dotIdx <= 0) return null

  const ext = fileName.slice(dotIdx).toLowerCase()
  if (!SUBTITLE_EXTENSIONS.has(ext)) return null
  const format = ext.slice(1) as SubtitleTextFormat

  const stem = fileName.slice(0, dotIdx)
  const stemLower = stem.toLowerCase()
  const baseLower = videoBase.toLowerCase()

  if (stemLower === baseLower) {
    return { format, language: null, forced: false, sdh: false }
  }

  if (stemLower.length <= baseLower.length) return null
  if (!stemLower.startsWith(baseLower) || stem[baseLower.length] !== '.') return null

  const rawSuffix = stem.slice(videoBase.length + 1)
  if (!rawSuffix) return null

  const tokens = rawSuffix.split('.')
  if (tokens.some((t) => t.length === 0)) return null

  // Disambiguate `.hi.` (Hindi vs Hearing Impaired): treat as SDH when another language is present.
  const hasOtherLang = tokens.some(
    (t) => t.toLowerCase() !== 'hi' && normalizeSubtitleLangToken(t) !== null
  )

  let language: string | null = null
  let forced = false
  let sdh = false
  let hasTrackIndex = false
  let sawMeaningfulToken = false

  for (const token of tokens) {
    const lower = token.toLowerCase()

    if (lower === 'forced') {
      forced = true
      sawMeaningfulToken = true
      continue
    }
    if (lower === 'sdh' || lower === 'cc') {
      sdh = true
      sawMeaningfulToken = true
      continue
    }
    if (lower === 'hi' && hasOtherLang) {
      sdh = true
      sawMeaningfulToken = true
      continue
    }
    if (lower === 'default' || lower === 'full' || lower === 'bakasub') {
      sawMeaningfulToken = true
      continue
    }
    if (IGNORED_LANG_TOKENS.has(lower)) {
      sawMeaningfulToken = true
      continue
    }
    if (TRACK_INDEX_RE.test(token)) {
      hasTrackIndex = true
      continue
    }

    const lang = normalizeSubtitleLangToken(token)
    if (!lang) return null
    if (language !== null && language !== lang) return null
    language = lang
    sawMeaningfulToken = true
  }

  if (hasTrackIndex && !sawMeaningfulToken) return null

  return { format, language, forced, sdh }
}

/**
 * Checks whether a subtitle's language satisfies `targetLang`.
 * - Exact canonical match (`pt-BR` == `pt-BR`) returns `true`.
 * - If either tag has no region/script subtag (`pt` from MKV `por` vs `pt-BR`), primary subtags match.
 * - If both carry explicit region/script subtags that differ (`pt-PT` vs `pt-BR`), returns `false`.
 */
export function matchesTargetLanguage(
  subtitleLang: string | null | undefined,
  targetLang: string | null | undefined
): boolean {
  if (!subtitleLang || !targetLang) return false
  const sub = canonicalTag(subtitleLang)
  const target = canonicalTag(targetLang)
  if (!sub || !target) return false
  if (sub.toLowerCase() === target.toLowerCase()) return true

  const subParts = sub.toLowerCase().split('-')
  const targetParts = target.toLowerCase().split('-')
  if (subParts.length === 1 || targetParts.length === 1) {
    return subParts[0] === targetParts[0]
  }
  return false
}

/**
 * Returns `true` when at least one non-forced subtitle (embedded or external, including
 * BakaSub-generated tracks) matches `targetLang`. Forced subtitles never count as coverage.
 */
export function isCoveredBySubtitles(
  subtitles: readonly LibrarySubtitle[],
  targetLang: string | null | undefined
): boolean {
  if (!targetLang) return false
  return subtitles.some((sub) => !sub.forced && matchesTargetLanguage(sub.language, targetLang))
}

/**
 * Builds normalized `embedded` subtitle entries from Sonarr/Radarr `mediaInfo.subtitles`
 * (and `subtitleStreams` details when available).
 */
export function buildEmbeddedSubtitles(
  embeddedLanguages: readonly string[],
  details?: readonly ArrEmbeddedSubtitleDetail[]
): LibrarySubtitle[] {
  if (details && details.length > 0) {
    return details.map((d) => ({
      source: 'embedded',
      language: d.language,
      forced: d.forced,
      sdh: d.sdh
    }))
  }
  return embeddedLanguages.map((language) => ({
    source: 'embedded',
    language,
    forced: false,
    sdh: false
  }))
}

export interface FileSubtitleScan {
  fileMissing: boolean
  warnings: LibraryItemWarning[]
  subtitles: LibrarySubtitle[]
}

export interface DirScanner {
  scanFile(mappedVideoPath: string, embedded: readonly LibrarySubtitle[]): Promise<FileSubtitleScan>
}

/**
 * Creates a directory scanner that performs at most one `readdir` per unique directory and reuses
 * its listing across all episodes/files sharing that folder. Missing paths yield `fileMissing: true`,
 * while unreadable folders (`EACCES`/`EPERM`) yield empty external subtitles + a warning without throwing.
 */
/** Max directory listings retained per scanner (LRU); bounds heap on libraries with thousands of folders. */
export const DIR_CACHE_MAX_ENTRIES = 96

export function createDirScanner(opts?: {
  readdir?: ReaddirFn
  log?: Pick<ScopedLogger, 'warn'>
  maxCachedDirs?: number
}): DirScanner {
  const readdir: ReaddirFn = opts?.readdir ?? ((dir) => fsReaddir(dir, { withFileTypes: true }))
  const log = opts?.log ?? logger.http
  const maxCachedDirs = Math.max(1, opts?.maxCachedDirs ?? DIR_CACHE_MAX_ENTRIES)
  // Insertion-ordered Map used as an LRU: hits are re-inserted, the oldest key is evicted first.
  const dirPromises = new Map<string, Promise<DirScanResult>>()

  const readFolder = (dir: string): Promise<DirScanResult> => {
    const key = dirCacheKey(dir)
    const existing = dirPromises.get(key)
    if (existing) {
      dirPromises.delete(key)
      dirPromises.set(key, existing)
      return existing
    }

    const promise = (async (): Promise<DirScanResult> => {
      try {
        const rawEntries = await readdir(dir)
        const entries: CachedDirEntry[] = []
        for (const entry of rawEntries) {
          if (typeof entry === 'string') {
            entries.push({ name: entry, lower: entry.toLowerCase() })
          } else if (!entry.isDirectory()) {
            entries.push({ name: entry.name, lower: entry.name.toLowerCase() })
          }
        }
        entries.sort((a, b) => (a.lower < b.lower ? -1 : a.lower > b.lower ? 1 : 0))
        return { status: 'ok', entries }
      } catch (err) {
        if (isErrnoCode(err, ['ENOENT', 'ENOTDIR'])) {
          return { status: 'missing' }
        }
        const code = err && typeof err === 'object' && 'code' in err ? String(err.code) : 'UNKNOWN'
        log.warn(`cannot read subtitle folder ${dir} (${code})`)
        return { status: 'unreadable', path: dir }
      }
    })()

    dirPromises.set(key, promise)
    while (dirPromises.size > maxCachedDirs) {
      const oldest = dirPromises.keys().next().value
      if (oldest === undefined) break
      dirPromises.delete(oldest)
    }
    return promise
  }

  return {
    async scanFile(mappedVideoPath, embedded) {
      const p = pathOps(mappedVideoPath)
      const dir = p.dirname(mappedVideoPath)
      const fileName = p.basename(mappedVideoPath)
      const ext = p.extname(fileName)
      const videoBase = ext ? fileName.slice(0, fileName.length - ext.length) : fileName

      const folder = await readFolder(dir)
      if (folder.status === 'missing') {
        return {
          fileMissing: true,
          warnings: [],
          subtitles: [...embedded]
        }
      }
      if (folder.status === 'unreadable') {
        return {
          fileMissing: false,
          warnings: [{ code: 'folder-unreadable', path: folder.path }],
          subtitles: [...embedded]
        }
      }

      const fileExists = hasFile(folder.entries, fileName, isWindowsPath(mappedVideoPath))
      const external: LibrarySubtitle[] = []

      for (const entry of folder.entries) {
        const parsed = parseLooseSubtitleFilename(entry.name, videoBase)
        if (!parsed) continue
        external.push({
          source: 'external',
          language: parsed.language,
          forced: parsed.forced,
          sdh: parsed.sdh,
          format: parsed.format,
          path: p.join(dir, entry.name)
        })
      }

      return {
        fileMissing: !fileExists,
        warnings: [],
        subtitles: [...embedded, ...external]
      }
    }
  }
}
