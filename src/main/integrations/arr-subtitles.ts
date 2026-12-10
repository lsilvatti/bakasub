import type { Dirent } from 'node:fs'
import { readdir as fsReaddir } from 'node:fs/promises'
import { posix, win32 } from 'node:path'
import type { LibraryItemWarning, LibrarySubtitle } from '../../shared/ipc-contract'
import { logger, type ScopedLogger } from '../logging/logger'
import { canonicalTag } from '../media/languages'
import { parseLooseSubtitleFilename } from '../media/loose-subtitles'
import type { BazarrLanguageEquivalence } from './bazarr-languages'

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

function matchesLanguageTag(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  const left = canonicalTag(a)
  const right = canonicalTag(b)
  if (!left || !right) return false
  if (left.toLowerCase() === right.toLowerCase()) return true

  const leftParts = left.toLowerCase().split('-')
  const rightParts = right.toLowerCase().split('-')
  if (leftParts.length === 1 || rightParts.length === 1) {
    return leftParts[0] === rightParts[0]
  }
  return false
}

/**
 * Checks whether a subtitle's language satisfies `targetLang`.
 * - Exact canonical match (`pt-BR` == `pt-BR`) returns `true`.
 * - If either tag has no region/script subtag (`pt` from MKV `por` vs `pt-BR`), primary subtags match.
 * - If both carry explicit region/script subtags that differ (`pt-PT` vs `pt-BR`), returns `false`.
 * - Bazarr equivalences (`equivalences`, empty without Bazarr) add one-way pairs: a subtitle that
 *   matches `from` also satisfies a target that matches `to`, never the reverse and never chained.
 */
export function matchesTargetLanguage(
  subtitleLang: string | null | undefined,
  targetLang: string | null | undefined,
  equivalences: readonly BazarrLanguageEquivalence[] = []
): boolean {
  if (matchesLanguageTag(subtitleLang, targetLang)) return true
  return equivalences.some(
    (eq) => matchesLanguageTag(subtitleLang, eq.from) && matchesLanguageTag(eq.to, targetLang)
  )
}

/**
 * Returns `true` when at least one non-forced subtitle (embedded or external, including
 * BakaSub-generated tracks) matches `targetLang`, directly or through `equivalences`. Forced
 * subtitles never count as coverage.
 */
export function isCoveredBySubtitles(
  subtitles: readonly LibrarySubtitle[],
  targetLang: string | null | undefined,
  equivalences: readonly BazarrLanguageEquivalence[] = []
): boolean {
  if (!targetLang) return false
  return subtitles.some(
    (sub) => !sub.forced && matchesTargetLanguage(sub.language, targetLang, equivalences)
  )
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

/** Max directory listings retained per scanner (LRU); bounds heap on libraries with thousands of folders. */
export const DIR_CACHE_MAX_ENTRIES = 96

/**
 * Creates a directory scanner that performs at most one `readdir` per unique directory and reuses
 * its listing across all episodes/files sharing that folder. Missing paths yield `fileMissing: true`,
 * while unreadable folders (`EACCES`/`EPERM`) yield empty external subtitles + a warning without throwing.
 */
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
