import type { LooseSubtitleInfo, SubtitleTrackInfo } from '@shared/ipc-contract'
import { pickSubtitleSource, type SubtitleSourcePick } from '@shared/subtitle-source'

/**
 * Source chosen automatically among the embedded tracks and the loose subtitles next to the
 * video. The rule is shared with the batch plan (`shared/subtitle-source.ts`).
 */
export function pickSource(
  tracks: readonly SubtitleTrackInfo[],
  looseSubtitles: readonly LooseSubtitleInfo[],
  preferred: readonly string[]
): SubtitleSourcePick | null {
  return pickSubtitleSource(tracks, looseSubtitles, preferred)
}

/** Embedded track chosen automatically (same rule as `pickSource`, without loose files). */
export function pickTrack(
  tracks: readonly SubtitleTrackInfo[],
  preferred: readonly string[]
): number | null {
  const pick = pickSubtitleSource(tracks, [], preferred)
  return pick?.origin === 'embedded' ? pick.id : null
}

/** Loose subtitles that can be a source: earlier BakaSub outputs are never offered. */
export function translatableLoose(
  looseSubtitles: readonly LooseSubtitleInfo[] | undefined
): LooseSubtitleInfo[] {
  return (looseSubtitles ?? []).filter((l) => !l.bakasubOutput)
}

/** The only translatable source of a video (text tracks plus loose files), else `null`. */
export function soleSource(
  tracks: readonly SubtitleTrackInfo[],
  looseSubtitles: readonly LooseSubtitleInfo[] | undefined
): SubtitleSourcePick | null {
  const text = tracks.filter((t) => t.format !== null)
  const loose = translatableLoose(looseSubtitles)
  if (text.length + loose.length !== 1) return null
  return text.length === 1
    ? { origin: 'embedded', id: text[0].id }
    : { origin: 'loose', path: loose[0].path }
}
