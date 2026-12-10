import type {
  BatchPlan,
  BatchPlanItem,
  LooseSubtitleInfo,
  MediaIdentification,
  MediaRef,
  SubtitleTrackInfo
} from '@shared/ipc-contract'

const baseName = (p: string): string => p.split(/[\\/]/).pop() ?? p

/** Library metadata seeded from Sonarr/Radarr (skips filename parsing). */
export interface LibraryBatchSeed {
  title: string
  ref: MediaRef | null
  season: number | null
  episode: number | null
  targetLang?: string | null
  groupKey?: string
}

/** The loose subtitle a row translates from; same shape as `BatchCreateItem.subtitle`. */
export interface LooseSource {
  path: string
  language?: string
}

/** One file of the batch as the wizard shows it: plan item + identification + user edits. */
export interface BatchRow {
  item: BatchPlanItem
  include: boolean
  /** Embedded track to translate from. Exclusive with `subtitle`. */
  trackId: number | null
  /** Loose subtitle file next to the video to translate from (`pipeline`). Exclusive with `trackId`. */
  subtitle: LooseSource | null
  /** What `media:identify` recognized (the work's TMDB match drives the automatic grouping). */
  match: MediaRef | null
  /** Title for grouping and labels: TMDB title, else the parsed one, else the file name. */
  title: string
  season: number | null
  episode: number | null
  /** Output of an earlier translation (`X.pt-BR.mkv` next to `X.mkv`): starts excluded. */
  previousOutput: boolean
  /** Fallback grouping key when seeded from the library without a TMDB match. */
  libraryGroupKey?: string
  /** Target language from Sonarr/Radarr (when overridden per series/movie). */
  libraryTargetLang?: string | null
}

/**
 * User changes, kept apart from the seed so a new identification never overwrites them. The
 * source is either `trackId` or `subtitle`: setting one replaces the other (see `mergeEdit`).
 */
export type RowEdit = Partial<
  Pick<BatchRow, 'include' | 'trackId' | 'subtitle' | 'season' | 'episode'>
>

/** `prev` with `next` on top; a new source (track or loose subtitle) drops the earlier one. */
export function mergeEdit(prev: RowEdit | undefined, next: RowEdit): RowEdit {
  const merged: RowEdit = { ...prev, ...next }
  if (next.subtitle) delete merged.trackId
  else if (next.trackId !== undefined && next.trackId !== null) delete merged.subtitle
  return merged
}

/** Lower-case BCP-47 tag, or `null` when it is not one. */
function canonical(tag: string): string | null {
  try {
    return Intl.getCanonicalLocales(tag)[0]?.toLowerCase() ?? null
  } catch {
    return null
  }
}

/** `dir/name` without the extension, and the language suffix BakaSub writes (`.pt-BR`). */
function split(path: string): { stem: string; lang: string | null; bare: string } {
  const stem = path.replace(/\.[^./\\]+$/, '')
  // Same rule as the Main's `langFromFilename`: a lower-case primary subtag after the last dot.
  const m = /\.([a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*)$/.exec(stem)
  return m
    ? { stem, lang: canonical(m[1]), bare: stem.slice(0, -m[0].length) }
    : { stem, lang: null, bare: stem }
}

/**
 * Files that look like the output of an earlier translation: a suffix in one of the target
 * languages, and the source (`X.mkv`, or `X.en.srt` for subtitles) in the same set of files.
 */
export function previousOutputs(
  paths: readonly string[],
  targetLangs: readonly string[]
): Set<string> {
  const targets = new Set(targetLangs.map(canonical).filter((x): x is string => x !== null))
  const parts = paths.map(split)
  const out = new Set<string>()
  parts.forEach((p, i) => {
    if (!p.lang || !targets.has(p.lang)) return
    const source = parts.some(
      (q, j) => j !== i && (q.stem === p.bare || q.bare === p.bare) && q.lang !== p.lang
    )
    if (source) out.add(paths[i])
  })
  return out
}

export function findLibrarySeed(
  librarySeeds: Readonly<Record<string, LibraryBatchSeed>> | null | undefined,
  path: string
): LibraryBatchSeed | undefined {
  if (!librarySeeds) return undefined
  const direct = librarySeeds[path]
  if (direct) return direct
  const name = baseName(path)
  const matches = Object.entries(librarySeeds).filter(([p]) => baseName(p) === name)
  return matches.length === 1 ? matches[0][1] : undefined
}

/**
 * Rows from the plan and the identifications (same order); skipped files and outputs of an
 * earlier translation start excluded. Files seeded from the library skip filename parsing.
 */
export function seedRows(
  plan: BatchPlan,
  ids: readonly (MediaIdentification | undefined)[],
  targetLangs: readonly string[] = [],
  librarySeeds?: Readonly<Record<string, LibraryBatchSeed>> | null
): BatchRow[] {
  const unseededPaths = plan.items
    .filter((it) => !findLibrarySeed(librarySeeds, it.path))
    .map((it) => it.path)
  const previous = previousOutputs(unseededPaths, targetLangs)
  return plan.items.map((item, i) => {
    const lib = findLibrarySeed(librarySeeds, item.path)
    if (lib) {
      return {
        item,
        include: !item.skipped,
        previousOutput: false,
        trackId: item.selected[0] ?? null,
        subtitle: item.subtitle ?? null,
        match: lib.ref,
        title: lib.title,
        season: lib.season,
        episode: lib.episode,
        libraryGroupKey: lib.groupKey,
        libraryTargetLang: lib.targetLang
      }
    }
    const id = ids[i]
    const rel = id?.release
    // `Show - 28`: absolute numbering, read as season 1 until the user says otherwise.
    const episode = rel?.episode ?? rel?.absoluteEpisode ?? null
    return {
      item,
      include: !item.skipped && !previous.has(item.path),
      previousOutput: previous.has(item.path),
      trackId: item.selected[0] ?? null,
      subtitle: item.subtitle ?? null,
      match: id?.match ? { provider: 'tmdb', id: id.match.id, kind: id.match.kind } : null,
      title: id?.match?.title ?? (rel?.title || baseName(item.path)),
      season: rel?.season ?? (episode !== null ? 1 : null),
      episode
    }
  })
}

export function applyEdits(rows: readonly BatchRow[], edits: Record<string, RowEdit>): BatchRow[] {
  return rows.map((r) => {
    const e = edits[r.item.path]
    if (!e) return r
    // A skipped file has nothing to translate: it cannot be included back. One source at a time.
    const source = e.subtitle
      ? { trackId: null }
      : e.trackId != null
        ? { subtitle: null }
        : ({} as RowEdit)
    return { ...r, ...e, ...source, include: r.item.skipped ? false : (e.include ?? r.include) }
  })
}

/** "The same track" across files: language + name + format (ids differ between releases). */
export const trackSignature = (t: SubtitleTrackInfo): string =>
  `${t.language ?? ''}|${(t.name ?? '').trim().toLowerCase()}|${t.format ?? ''}`

/** "The same loose subtitle" across files: language + format + kind (file names differ). */
export const looseSignature = (l: LooseSubtitleInfo): string =>
  `loose|${l.language ?? ''}|${l.format}|${l.forced ? 'forced' : ''}|${l.sdh ? 'sdh' : ''}`

export const trackOf = (r: BatchRow): SubtitleTrackInfo | undefined =>
  r.item.tracks?.find((t) => t.id === r.trackId)

/** The loose subtitle a row translates from, as the plan listed it. */
export const looseOf = (r: BatchRow): LooseSubtitleInfo | undefined =>
  r.subtitle ? r.item.looseSubtitles?.find((l) => l.path === r.subtitle!.path) : undefined

/**
 * Loose subtitles offered for a video. Earlier BakaSub outputs are never a source, so they are
 * not offered either.
 */
export const looseChoices = (item: BatchPlanItem): LooseSubtitleInfo[] =>
  (item.looseSubtitles ?? []).filter((l) => !l.bakasubOutput)

/** The row has something to pick from: a track (even an image one) or a loose subtitle. */
export const hasSources = (item: BatchPlanItem): boolean =>
  !!item.tracks?.length || looseChoices(item).length > 0

/** Signature of what the row translates from (track or loose subtitle), if known. */
export function sourceSignature(r: BatchRow): string | undefined {
  const loose = looseOf(r)
  if (loose) return looseSignature(loose)
  const t = trackOf(r)
  return t ? trackSignature(t) : undefined
}

/** Format of the source text: of the chosen track, or of the loose file (name as a fallback). */
export function sourceFormat(r: BatchRow): string | undefined {
  if (r.subtitle) return looseOf(r)?.format ?? r.subtitle.path.split('.').pop()?.toLowerCase()
  return trackOf(r)?.format ?? undefined
}

/** Most common chosen source (track or loose subtitle) among the rows (ties: first seen). */
export function majorityTrack(rows: readonly BatchRow[]): string | undefined {
  const count = new Map<string, number>()
  for (const r of rows) {
    const sig = sourceSignature(r)
    if (sig) count.set(sig, (count.get(sig) ?? 0) + 1)
  }
  let best: string | undefined
  for (const [sig, n] of count) if (best === undefined || n > count.get(best)!) best = sig
  return best
}

const sourceOf = (l: LooseSubtitleInfo): LooseSource => ({
  path: l.path,
  ...(l.language ? { language: l.language } : {})
})

/** Edits that pick, in every row that has it, the source with `signature` (track or loose). */
export function trackEdits(rows: readonly BatchRow[], signature: string): Record<string, RowEdit> {
  const out: Record<string, RowEdit> = {}
  for (const r of rows) {
    const t = r.item.tracks?.find((x) => x.format !== null && trackSignature(x) === signature)
    if (t) {
      out[r.item.path] = { trackId: t.id }
      continue
    }
    const l = looseChoices(r.item).find((x) => looseSignature(x) === signature)
    if (l) out[r.item.path] = { subtitle: sourceOf(l) }
  }
  return out
}

/** A source offered for a set of rows: an embedded text track or a loose subtitle. */
export type SourceChoice = { signature: string; count: number } & (
  | { track: SubtitleTrackInfo; loose?: undefined }
  | { loose: LooseSubtitleInfo; track?: undefined }
)

/** Sources offered for a set of rows, by signature, most common first (embedded before loose). */
export function trackChoices(rows: readonly BatchRow[]): SourceChoice[] {
  const m = new Map<string, SourceChoice>()
  const add = (
    signature: string,
    pick: { track: SubtitleTrackInfo } | { loose: LooseSubtitleInfo }
  ): void => {
    const e = m.get(signature)
    if (e) e.count++
    else m.set(signature, { signature, count: 1, ...pick } as SourceChoice)
  }
  for (const r of rows) {
    for (const t of r.item.tracks ?? []) if (t.format !== null) add(trackSignature(t), { track: t })
    for (const l of looseChoices(r.item)) add(looseSignature(l), { loose: l })
  }
  // Stable sort: most common first; on a tie the embedded ones (added first) come before loose.
  return [...m.values()].sort((a, b) => b.count - a.count)
}

/**
 * Why a row needs a look. `blocking` ones stop the batch (an included video without a track);
 * the rest are advice: the file is excluded (skipped) or will run with less context.
 */
export type RowProblem =
  | 'no-subtitle-track'
  | 'no-supported-track'
  | 'probe-failed'
  | 'no-track'
  | 'odd-track'
  | 'no-episode'

export const BLOCKING: ReadonlySet<RowProblem> = new Set(['no-track'])

export function rowProblem(
  r: BatchRow,
  ctx: { majority?: string; series: boolean }
): RowProblem | null {
  if (r.item.skipped) return r.item.skipped
  if (!r.include) return null
  if (r.item.tracks && r.trackId === null && !r.subtitle) return 'no-track'
  const sig = sourceSignature(r)
  if (sig && ctx.majority && sig !== ctx.majority) return 'odd-track'
  if (ctx.series && (r.season === null || r.episode === null)) return 'no-episode'
  return null
}
