import { z } from 'zod'
import type { SubtitleTextFormat } from '../../shared/ipc-contract'
import { canonicalTag, toBcp47 } from './languages'

export type SubtitleFormatId = SubtitleTextFormat

export interface SubtitleTrack {
  readonly id: number
  readonly codecId: string
  /** `null` when the track cannot be translated (see `unsupported`). */
  readonly format: SubtitleFormatId | null
  /** MP4 only: container track ID used by ffmpeg to select the stream. */
  readonly streamId?: number
  /** `image-based`: PGS/VobSub/DVB (requires OCR, out of scope). `no-parser`: unsupported text codec. */
  readonly unsupported?: 'image-based' | 'no-parser'
  readonly language?: string
  readonly name?: string
  readonly default: boolean
  readonly forced: boolean
  readonly eventCount?: number
}

export interface MkvInfo {
  /** MP4 source: subtitles are extracted via ffmpeg (`mkvextract` only reads Matroska). */
  readonly mp4?: true
  readonly subtitles: readonly SubtitleTrack[]
  readonly attachments: number
  /** Frames per second of the first video track; omitted if not reported by the container. */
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
/** MP4 containers omit `codec_id`; `mkvmerge` only exposes the codec name. */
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

/** `default_duration` is the duration of a single frame in nanoseconds. */
function toFps(defaultDuration: unknown): number | undefined {
  return typeof defaultDuration === 'number' && defaultDuration > 0
    ? 1e9 / defaultDuration
    : undefined
}

function trackFormat(
  codecId: string,
  mp4: { codec: string; streamId: number | undefined } | null
): Pick<SubtitleTrack, 'format' | 'unsupported' | 'streamId'> {
  if (!mp4) {
    const format = CODECS[codecId] ?? null
    if (format) return { format }
    return { format, unsupported: IMAGE_CODECS.has(codecId) ? 'image-based' : 'no-parser' }
  }
  // `Timed Text` (tx3g/mov_text) is the standard MP4 text track; ffmpeg converts it to SRT.
  if (mp4.codec === 'Timed Text' && mp4.streamId !== undefined)
    return { format: 'srt', streamId: mp4.streamId }
  return { format: null, unsupported: mp4.codec === 'VobSub' ? 'image-based' : 'no-parser' }
}

/**
 * Parses `mkvmerge -J` output into subtitle tracks and video fps.
 * Throws on malformed JSON or an unrecognized container.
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
