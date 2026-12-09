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
