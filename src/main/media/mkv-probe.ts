import { z } from 'zod'
import type { SubtitleTextFormat } from '../../shared/ipc-contract'
import { canonicalTag, toBcp47 } from './languages'

export type SubtitleFormatId = SubtitleTextFormat

export interface SubtitleTrack {
  readonly id: number
  readonly codecId: string
  /** `null` quando a faixa não pode ser traduzida (ver `unsupported`). */
  readonly format: SubtitleFormatId | null
  /** Só MP4: o track ID do container, por onde o ffmpeg seleciona a faixa. */
  readonly streamId?: number
  /** `image-based`: PGS/VobSub/DVB (exigiria OCR, fora do escopo). `no-parser`: texto sem parser. */
  readonly unsupported?: 'image-based' | 'no-parser'
  readonly language?: string
  readonly name?: string
  readonly default: boolean
  readonly forced: boolean
  readonly eventCount?: number
}

export interface MkvInfo {
  /** Origem MP4: as legendas são extraídas pelo ffmpeg (`mkvextract` só lê Matroska). */
  readonly mp4?: true
  readonly subtitles: readonly SubtitleTrack[]
  readonly attachments: number
  /** Quadros por segundo da primeira faixa de vídeo; ausente se o container não informa. */
  readonly fps?: number
}

const CODECS: Readonly<Record<string, SubtitleFormatId>> = {
  'S_TEXT/UTF8': 'srt',
  'S_TEXT/ASCII': 'srt',
  'S_TEXT/ASS': 'ass',
  'S_TEXT/SSA': 'ssa',
  'S_TEXT/WEBVTT': 'vtt'
}
const IMAGE_CODECS = new Set(['S_HDMV/PGS', 'S_VOBSUB', 'S_DVBSUB', 'S_IMAGE/BMP'])
/** MP4 não traz `codec_id`: o `mkvmerge` só dá o nome do codec. */
const MP4_CONTAINER = 'MP4/QuickTime'

const Identify = z.looseObject({
  container: z
    .looseObject({ recognized: z.boolean().optional(), type: z.string().optional() })
    .optional(),
  tracks: z
    .array(
      z.looseObject({
        id: z.number(),
        type: z.string(),
        codec: z.string().optional(),
        properties: z
          .looseObject({
            codec_id: z.string().optional(),
            language: z.string().optional(),
            language_ietf: z.string().optional(),
            track_name: z.string().optional(),
            default_track: z.boolean().optional(),
            forced_track: z.boolean().optional(),
            num_index_entries: z.number().optional(),
            number: z.number().int().optional(),
            default_duration: z.unknown().optional()
          })
          .optional()
      })
    )
    .default([]),
  attachments: z.array(z.unknown()).optional()
})

/** `default_duration` é a duração de um quadro em nanossegundos. */
function toFps(defaultDuration: unknown): number | undefined {
  return typeof defaultDuration === 'number' && defaultDuration > 0
    ? 1e9 / defaultDuration
    : undefined
}

/** Formato de uma faixa de legenda, ou o motivo de não dar para usá-la. */
function trackFormat(
  codecId: string,
  mp4: { codec: string; streamId: number | undefined } | null
): Pick<SubtitleTrack, 'format' | 'unsupported' | 'streamId'> {
  if (!mp4) {
    const format = CODECS[codecId] ?? null
    if (format) return { format }
    return { format, unsupported: IMAGE_CODECS.has(codecId) ? 'image-based' : 'no-parser' }
  }
  // `Timed Text` (tx3g/mov_text) é a faixa de texto usual do MP4; o ffmpeg a converte para SRT.
  if (mp4.codec === 'Timed Text' && mp4.streamId !== undefined)
    return { format: 'srt', streamId: mp4.streamId }
  return { format: null, unsupported: mp4.codec === 'VobSub' ? 'image-based' : 'no-parser' }
}

/**
 * `mkvmerge -J` -> faixas de legenda e fps do vídeo.
 * Lança para JSON fora da forma ou container não reconhecido.
 */
export function parseIdentify(json: unknown): MkvInfo {
  const id = Identify.parse(json)
  if (id.container?.recognized === false) throw new Error('Container not recognized')
  const mp4 = id.container?.type === MP4_CONTAINER
  const subtitles = id.tracks
    .filter((t) => t.type === 'subtitles')
    .map((t): SubtitleTrack => {
      const p = t.properties ?? {}
      const codecId = p.codec_id ?? (mp4 ? (t.codec ?? '') : '')
      const language = canonicalTag(p.language_ietf) ?? toBcp47(p.language)
      return {
        id: t.id,
        codecId,
        ...trackFormat(codecId, mp4 ? { codec: t.codec ?? '', streamId: p.number } : null),
        language,
        ...(p.track_name ? { name: p.track_name } : {}),
        default: p.default_track ?? false,
        forced: p.forced_track ?? false,
        ...(p.num_index_entries !== undefined ? { eventCount: p.num_index_entries } : {})
      } as SubtitleTrack
    })
  const video = id.tracks.find((t) => t.type === 'video')
  const fps = toFps(video?.properties?.default_duration)
  return {
    ...(mp4 ? { mp4 } : {}),
    subtitles,
    attachments: id.attachments?.length ?? 0,
    ...(fps ? { fps } : {})
  }
}
