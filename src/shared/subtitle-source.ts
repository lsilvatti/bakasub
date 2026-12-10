import type { SubtitleTextFormat } from './ipc-contract'

/** Track names indicating signs/songs tracks (little or no dialogue). */
const SIGNS = /sign|song|karaoke|lyric/i

/** Track name pattern written by the muxer when embedding BakaSub output into MKV: `<Language> (BakaSub)`. */
const BAKASUB_TRACK_NAME = /\(BakaSub\)\s*$/i

/** Minimal embedded track shape required by ranking (`SubtitleTrack` in Main and `SubtitleTrackInfo` over IPC). */
export interface EmbeddedTrackLike {
  readonly id: number
  readonly format: SubtitleTextFormat | null
  readonly language?: string
  readonly name?: string
  readonly forced: boolean
  readonly eventCount?: number
}

/** Minimal sidecar subtitle shape required by ranking (`LooseSubtitleInfo`). */
export interface LooseSubtitleLike {
  readonly path: string
  readonly format: SubtitleTextFormat
  readonly language: string | null
  readonly forced: boolean
  readonly sdh: boolean
  /** Output from a previous BakaSub run. */
  readonly bakasubOutput: boolean
}

/** Selected source reference (embedded track or loose subtitle), never copied subtitle data. */
export type SubtitleSourcePick =
  | { readonly origin: 'embedded'; readonly id: number }
  | { readonly origin: 'loose'; readonly path: string }

interface Candidate {
  readonly pick: SubtitleSourcePick
  readonly language: string | undefined
  readonly format: SubtitleTextFormat
  readonly forced: boolean
  readonly signs: boolean
  readonly sdh: boolean
  readonly eventCount: number
  /** Previous BakaSub output; never auto-selected. */
  readonly output: boolean
}

const primary = (tag: string | null | undefined): string | undefined =>
  tag ? tag.split('-')[0].split('_')[0].toLowerCase() : undefined

const embedded = (t: EmbeddedTrackLike & { format: SubtitleTextFormat }): Candidate => ({
  pick: { origin: 'embedded', id: t.id },
  language: primary(t.language),
  format: t.format,
  forced: t.forced,
  signs: !!t.name && SIGNS.test(t.name),
  sdh: false,
  eventCount: t.eventCount ?? 0,
  output: !!t.name && BAKASUB_TRACK_NAME.test(t.name)
})

const loose = (l: LooseSubtitleLike): Candidate => ({
  pick: { origin: 'loose', path: l.path },
  language: primary(l.language),
  format: l.format,
  forced: l.forced,
  signs: false,
  sdh: l.sdh,
  eventCount: 0,
  output: l.bakasubOutput
})

/** ASS/SSA carry styling and positioning; SRT and VTT tie. */
const styled = (f: SubtitleTextFormat): number => (f === 'ass' || f === 'ssa' ? 0 : 1)

const identity = (c: Candidate): string | number =>
  c.pick.origin === 'embedded' ? c.pick.id : c.pick.path

/**
 * Unified ranking for translation sources (embedded tracks and adjacent loose subtitles),
 * shared by single-file and batch flows. Negative means `a` ranks ahead of `b`.
 *
 * Criteria in priority order (first tie-breaker wins):
 * 1. Language: position in the preferred source languages list (`en-US` matches `en`);
 *    unknown or unlisted languages rank after all preferred ones.
 * 2. Full tracks before forced tracks.
 * 3. ASS/SSA before SRT/VTT; dialogue before signs/songs tracks.
 * 4. Embedded vs. loose tie-breaker (same language, type, and format): embedded wins,
 *    as it ships with the release rather than relying on an external file. Loose subtitles
 *    remain in the list as alternatives.
 * 5. Deterministic tie-breakers: higher event count (embedded only; loose files have no
 *    count), non-SDH, then lowest track id or lexicographical path order.
 *
 * Previous BakaSub outputs (loose `<base>.<target>.<ext>` or `.bakasub.`, embedded
 * `<Language> (BakaSub)`) sort last behind all other sources and are never auto-selected
 * by `pickSubtitleSource`, even as a last resort.
 */
function compare(prefs: readonly (string | undefined)[], a: Candidate, b: Candidate): number {
  const langRank = (c: Candidate): number => {
    const i = c.language === undefined ? -1 : prefs.indexOf(c.language)
    return i === -1 ? prefs.length : i
  }
  const key = (c: Candidate): number[] => [
    c.output ? 1 : 0,
    langRank(c),
    c.forced ? 1 : 0,
    styled(c.format),
    c.signs ? 1 : 0,
    c.pick.origin === 'embedded' ? 0 : 1,
    -c.eventCount,
    c.sdh ? 1 : 0
  ]
  const ka = key(a)
  const kb = key(b)
  for (let i = 0; i < ka.length; i++) if (ka[i] !== kb[i]) return ka[i] - kb[i]
  const ia = identity(a)
  const ib = identity(b)
  return ia === ib ? 0 : ia < ib ? -1 : 1
}

function rank(
  tracks: readonly EmbeddedTrackLike[],
  looseSubtitles: readonly LooseSubtitleLike[],
  preferredLangs: readonly string[]
): Candidate[] {
  const prefs = preferredLangs.map(primary)
  const candidates: Candidate[] = [
    ...tracks.flatMap((t) => (t.format === null ? [] : [embedded({ ...t, format: t.format })])),
    ...looseSubtitles.map(loose)
  ]
  return candidates.sort((a, b) => compare(prefs, a, b))
}

/**
 * Candidate sources ordered best to worst. Non-text tracks (VobSub/PGS) are excluded.
 * Previous BakaSub outputs remain at the end so the UI can offer them as manual alternatives.
 */
export function rankSubtitleSources(
  tracks: readonly EmbeddedTrackLike[],
  looseSubtitles: readonly LooseSubtitleLike[],
  preferredLangs: readonly string[]
): SubtitleSourcePick[] {
  return rank(tracks, looseSubtitles, preferredLangs).map((c) => c.pick)
}

/** Source chosen by auto-selection (see `compare`), or `null` when none is eligible. */
export function pickSubtitleSource(
  tracks: readonly EmbeddedTrackLike[],
  looseSubtitles: readonly LooseSubtitleLike[],
  preferredLangs: readonly string[]
): SubtitleSourcePick | null {
  return rank(tracks, looseSubtitles, preferredLangs).find((c) => !c.output)?.pick ?? null
}
