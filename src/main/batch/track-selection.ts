import {
  pickSubtitleSource,
  type LooseSubtitleLike,
  type SubtitleSourcePick
} from '../../shared/subtitle-source'
import type { SubtitleTrack } from '../media/mkv-probe'

export type NoTrackReason = 'no-subtitle-track' | 'no-supported-track'

/**
 * Fonte a traduzir de um vídeo: a regra única de `shared/subtitle-source.ts` (idioma de origem,
 * completa, ASS, diálogo; empate embutida × solta vai para a embutida) aplicada às faixas
 * embutidas e às legendas soltas ao lado do vídeo.
 */
export function selectTranslationSource(
  tracks: readonly SubtitleTrack[],
  looseSubtitles: readonly LooseSubtitleLike[],
  preferredLangs: readonly string[]
): SubtitleSourcePick | { reason: NoTrackReason } {
  const pick = pickSubtitleSource(tracks, looseSubtitles, preferredLangs)
  if (pick) return pick
  // Há faixas, mas nenhuma de texto (VobSub/PGS) nem solta utilizável: o vídeo existe sem fonte.
  return { reason: tracks.length > 0 ? 'no-supported-track' : 'no-subtitle-track' }
}

/** Extração em lote: por padrão todas as faixas de texto suportadas. */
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
