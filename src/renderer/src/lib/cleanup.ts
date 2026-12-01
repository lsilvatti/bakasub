import type { SubtitleCleanupOptions } from '@shared/ipc-contract'

/** First use: nothing is cleaned. "Keep song lyrics" waits for the hearing-impaired removal. */
export const NO_CLEANUP: SubtitleCleanupOptions = {
  hearingImpaired: false,
  keepLyrics: true,
  removeTags: false,
  removeEmoji: false
}

/** How many of the files to translate the cleanup reaches (ASS and SSA are never changed). */
export type CleanupSupport = 'full' | 'partial' | 'none'

const UNSUPPORTED: ReadonlySet<string> = new Set(['ass', 'ssa'])

export const formatOfPath = (path: string): string | undefined =>
  /\.([^./\\]+)$/.exec(path)?.[1].toLowerCase()

/** `formats`: one per file to translate; unknown ones count as cleanable. */
export function cleanupSupport(formats: readonly (string | null | undefined)[]): CleanupSupport {
  const unsupported = formats.filter((f) => !!f && UNSUPPORTED.has(f)).length
  if (!unsupported) return 'full'
  return unsupported === formats.length ? 'none' : 'partial'
}

/** What a request sends: the choice, or nothing when it would not clean any file. */
export function activeCleanup(
  options: SubtitleCleanupOptions | undefined,
  support: CleanupSupport
): SubtitleCleanupOptions | undefined {
  if (!options || support === 'none') return undefined
  return options.hearingImpaired || options.removeTags || options.removeEmoji ? options : undefined
}

export const sameCleanup = (a: SubtitleCleanupOptions, b: SubtitleCleanupOptions): boolean =>
  (Object.keys(NO_CLEANUP) as (keyof SubtitleCleanupOptions)[]).every((k) => a[k] === b[k])
