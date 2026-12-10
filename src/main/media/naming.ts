import { access } from 'node:fs/promises'
import { basename, dirname, extname, join } from 'node:path'
import { canonicalTag } from './languages'

const KNOWN = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' })

/** Extracts a language suffix before the extension (`ep01.pt-BR.ass` -> `pt-BR`), matching only short valid tags. */
export function langFromFilename(path: string): string | undefined {
  const stem = basename(path, extname(path))
  // Lowercase primary subtag (scene tags like "WEB"/"DUAL" are uppercase) recognized by ICU.
  const m = /\.([a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)$/.exec(stem)
  if (!m || !KNOWN.of(m[1].split('-')[0])) return undefined
  return canonicalTag(m[1])
}

/** Base filename without extension or any trailing language suffix. */
function stemOf(path: string): string {
  const stem = basename(path, extname(path))
  const lang = langFromFilename(path)
  return lang ? stem.slice(0, stem.lastIndexOf('.')) : stem
}

export const outputNames = {
  /** Muxed video path: replaces the source MKV in place, or emits `<base>.mkv` for other containers. */
  muxed: (source: string): string =>
    extname(source).toLowerCase() === '.mkv'
      ? source
      : join(dirname(source), `${basename(source, extname(source))}.mkv`),
  subtitle: (source: string, lang: string, ext = extname(source).slice(1)): string =>
    `${stemOf(source)}.${lang}.${ext}`,
  extracted: (source: string, trackId: number, lang: string | undefined, ext: string): string =>
    `${stemOf(source)}.${trackId}.${lang ?? 'und'}.${ext}`,
  /** Player-compatible naming: `<base>.<lang>.<ext>` (with `index`: `<base>.<lang>.<n>.<ext>`). */
  extractedForPlayer: (
    source: string,
    lang: string | undefined,
    ext: string,
    index?: number
  ): string => `${stemOf(source)}.${lang ?? 'und'}${index === undefined ? '' : `.${index}`}.${ext}`,
  /** Temp file in the same directory for atomic rename; hidden on Unix. */
  partial: (finalPath: string): string =>
    join(
      dirname(finalPath),
      `.${basename(finalPath, extname(finalPath))}.bakasub-partial${extname(finalPath)}`
    )
}

const exists = (p: string): Promise<boolean> =>
  access(p).then(
    () => true,
    () => false
  )

/**
 * Computes player-mode filenames for extracted tracks in order. Unique languages use
 * `<base>.<lang>.<ext>`; duplicate languages get 1-based suffixes `<base>.<lang>.<n>.<ext>`
 * so two tracks never collide.
 */
export function playerNames(
  source: string,
  tracks: readonly { language?: string; format: string }[]
): string[] {
  const key = (t: { language?: string }): string => t.language ?? 'und'
  const total = new Map<string, number>()
  for (const t of tracks) total.set(key(t), (total.get(key(t)) ?? 0) + 1)
  const seen = new Map<string, number>()
  return tracks.map((t) => {
    const n = (seen.get(key(t)) ?? 0) + 1
    seen.set(key(t), n)
    return outputNames.extractedForPlayer(
      source,
      t.language,
      t.format,
      (total.get(key(t)) ?? 0) > 1 ? n : undefined
    )
  })
}

/** Target output path: overwrites any existing file unless it matches `protect`, in which case a unique name is chosen. */
export async function resolveOutputPath(
  dir: string,
  name: string,
  opts: { protect?: string } = {}
): Promise<string> {
  const target = join(dir, name)
  return target === opts.protect ? uniquePath(dir, name) : target
}

/** Returns `dir/name`, or `name (2)`, `name (3)`, … until an unused path is found. */
export async function uniquePath(dir: string, name: string): Promise<string> {
  const ext = extname(name)
  const stem = basename(name, ext)
  let candidate = join(dir, name)
  for (let n = 2; await exists(candidate); n++) candidate = join(dir, `${stem} (${n})${ext}`)
  return candidate
}
