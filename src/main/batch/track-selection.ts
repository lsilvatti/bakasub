import {
  pickSubtitleSource,
  type LooseSubtitleLike,
  type SubtitleSourcePick
} from '../../shared/subtitle-source'
import type { SubtitleTrack } from '../media/mkv-probe'

export type NoTrackReason = 'no-subtitle-track' | 'no-supported-track'

/**
 * Picks the translation source for a video using the shared rule in `shared/subtitle-source.ts`
 * (source language, full track, ASS, dialogue; embedded wins ties over loose subtitles).
 */
export function selectTranslationSource(
  tracks: readonly SubtitleTrack[],
  looseSubtitles: readonly LooseSubtitleLike[],
  preferredLangs: readonly string[]
): SubtitleSourcePick | { reason: NoTrackReason } {
  const pick = pickSubtitleSource(tracks, looseSubtitles, preferredLangs)
  if (pick) return pick
  // Video has tracks, but none are text-based (e.g. VobSub/PGS) and no usable loose subtitle exists.
  return { reason: tracks.length > 0 ? 'no-supported-track' : 'no-subtitle-track' }
}

/** Batch extract defaults to all supported text subtitle tracks. */
export function selectExtractTracks(
  tracks: readonly SubtitleTrack[]
): { trackIds: number[] } | { reason: NoTrackReason } {
  if (tracks.length === 0) return { reason: 'no-subtitle-track' }
  const ids = tracks
    .filter((t) => t.format !== null)
    .map((t) => t.id)
    .sort((a, b) => a - b)
  return ids.length ? { trackIds: ids } : { reason: 'no-supported-track' }
}
