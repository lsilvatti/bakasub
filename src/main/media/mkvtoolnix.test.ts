import { describe, expect, it } from 'vitest'
import { buildExtractArgs, buildMuxArgs, interpretExit, parseGuiLine } from './mkvtoolnix'
import { parseIdentify } from './mkv-probe'
import { toBcp47 } from './languages'

/** Representative `mkvmerge -J` payload (used fields + extra noise). Validate against the real binary. */
const IDENTIFY = {
  container: { recognized: true, supported: true, type: 'Matroska' },
  tracks: [
    { id: 0, type: 'video', codec: 'AVC', properties: { codec_id: 'V_MPEG4/ISO/AVC' } },
    {
      id: 1,
      type: 'audio',
      codec: 'AAC',
      properties: { codec_id: 'A_AAC', language: 'jpn', language_ietf: 'ja' }
    },
    {
      id: 2,
      type: 'subtitles',
      codec: 'SubStationAlpha',
      properties: {
        codec_id: 'S_TEXT/ASS',
        language: 'eng',
        track_name: 'Full Subs',
        default_track: true,
        forced_track: false,
        num_index_entries: 412
      }
    },
    {
      id: 3,
      type: 'subtitles',
      codec: 'SubRip/SRT',
      properties: {
        codec_id: 'S_TEXT/UTF8',
        language: 'por',
        language_ietf: 'pt-BR',
        forced_track: true
      }
    },
    {
      id: 4,
      type: 'subtitles',
      codec: 'HDMV PGS',
      properties: { codec_id: 'S_HDMV/PGS', language: 'und' }
    },
    { id: 5, type: 'subtitles', codec: 'WebVTT', properties: { codec_id: 'S_TEXT/WEBVTT' } },
    {
      id: 6,
      type: 'subtitles',
      codec: 'SSA',
      properties: { codec_id: 'S_TEXT/SSA', language: 'xyz' }
    },
    { id: 7, type: 'subtitles', codec: 'USF', properties: { codec_id: 'S_TEXT/USF' } }
  ],
  attachments: [{ id: 1, file_name: 'font.ttf' }]
}

describe('toBcp47', () => {
  it('maps ISO 639-2 (B and T) to BCP-47; und/unknown returns undefined', () => {
    expect(toBcp47('eng')).toBe('en')
    expect(toBcp47('jpn')).toBe('ja')
    expect(toBcp47('por')).toBe('pt')
    expect(toBcp47('fre')).toBe('fr')
    expect(toBcp47('fra')).toBe('fr')
    expect(toBcp47('und')).toBeUndefined()
    expect(toBcp47('xyz')).toBeUndefined()
  })
})

describe('parseIdentify', () => {
  const info = parseIdentify(IDENTIFY)
  it('extracts only subtitle tracks with format, language, flags, and event count', () => {
    expect(info.subtitles.map((t) => t.id)).toEqual([2, 3, 4, 5, 6, 7])
    expect(info.subtitles[0]).toEqual({
      id: 2,
      codecId: 'S_TEXT/ASS',
      format: 'ass',
      language: 'en',
      name: 'Full Subs',
      default: true,
      forced: false,
      eventCount: 412
    })
    expect(info.subtitles[1]).toMatchObject({ format: 'srt', language: 'pt-BR', forced: true })
  })
  it('supports WebVTT; marks PGS and unparsed text tracks unsupported with reason', () => {
    expect(info.subtitles[2]).toMatchObject({ format: null, unsupported: 'image-based' })
    expect(info.subtitles[3]).toMatchObject({ format: 'vtt', codecId: 'S_TEXT/WEBVTT' })
    expect(info.subtitles[3]).not.toHaveProperty('unsupported')
    expect(info.subtitles[4]).toMatchObject({ format: 'ssa', language: undefined })
    expect(info.subtitles[5]).toMatchObject({ format: null, unsupported: 'no-parser' })
  })
  it('counts attachments (ASS fonts)', () => {
    expect(info.attachments).toBe(1)
  })
  it('throws on unrecognized container', () => {
    expect(() => parseIdentify({ container: { recognized: false }, tracks: [] })).toThrow()
  })
})

describe('parseIdentify: video fps', () => {
  const video = (default_duration?: unknown, id = 0): object => ({
    id,
    type: 'video',
    properties: { codec_id: 'V_MPEG4/ISO/AVC', default_duration }
  })
  const fps = (...tracks: object[]): number | undefined => parseIdentify({ tracks }).fps

  it('derives fps from default_duration (ns per frame)', () => {
    expect(fps(video(41708333))).toBeCloseTo(23.976, 3)
    expect(fps(video(40000000))).toBe(25)
  })
  it('uses the first video track even when it lacks duration', () => {
    expect(fps(video(40000000), video(41708333, 1))).toBe(25)
    expect(fps(video(undefined), video(41708333, 1))).toBeUndefined()
  })
  it.each([undefined, 0, -1, '41708333', null])('omits fps when default_duration is %s', (v) => {
    expect(parseIdentify({ tracks: [video(v)] })).not.toHaveProperty('fps')
  })
  it('returns undefined fps when there is no video track', () => {
    expect(
      fps({ id: 0, type: 'audio', properties: { default_duration: 21333333 } })
    ).toBeUndefined()
  })
})

describe('parseGuiLine', () => {
  it('parses progress, warning, and error; returns null for other lines', () => {
    expect(parseGuiLine('#GUI#progress 42%')).toEqual({ type: 'progress', percent: 42 })
    expect(parseGuiLine('#GUI#warning Something odd')).toEqual({
      type: 'warning',
      message: 'Something odd'
    })
    expect(parseGuiLine('#GUI#error Bad thing')).toEqual({ type: 'error', message: 'Bad thing' })
    expect(parseGuiLine('Multiplexing took 3 seconds.')).toBeNull()
  })
})

describe('interpretExit', () => {
  it('0 = ok, 1 = warnings (success), others = error', () => {
    expect(interpretExit(0)).toBe('ok')
    expect(interpretExit(1)).toBe('warnings')
    expect(interpretExit(2)).toBe('error')
    expect(interpretExit(null)).toBe('error')
  })
})

describe('buildMuxArgs', () => {
  const base = {
    source: '/v/ep.mkv',
    output: '/out/.ep.pt-BR.bakasub-partial.mkv',
    subtitles: [
      {
        path: '/w/sub.ass',
        language: 'pt-BR',
        name: 'Brazilian Portuguese (BakaSub)',
        default: true
      }
    ],
    sourceSubtitleTrackIds: [2, 3]
  }
  it('drops requested tracks from source (previous BakaSub translation)', () => {
    const args = buildMuxArgs({
      ...base,
      sourceSubtitleTrackIds: [2],
      dropSubtitleTrackIds: [3, 5],
      setDefault: true,
      keepOriginalSubtitles: true
    })
    expect(args.slice(3, 8)).toEqual([
      '--subtitle-tracks',
      '!3,5',
      '--default-track-flag',
      '2:no',
      '/v/ep.mkv'
    ])
  })
  it('keeps original tracks while clearing their default flag; sets new track as default with language and name', () => {
    expect(buildMuxArgs({ ...base, setDefault: true, keepOriginalSubtitles: true })).toEqual([
      '--gui-mode',
      '-o',
      '/out/.ep.pt-BR.bakasub-partial.mkv',
      '--default-track-flag',
      '2:no',
      '--default-track-flag',
      '3:no',
      '/v/ep.mkv',
      '--language',
      '0:pt-BR',
      '--track-name',
      '0:Brazilian Portuguese (BakaSub)',
      '--default-track-flag',
      '0:yes',
      '/w/sub.ass'
    ])
  })
  it('leaves originals untouched when setDefault is false; removes original subtitles when keepOriginalSubtitles is false', () => {
    const a = buildMuxArgs({
      ...base,
      subtitles: [{ ...base.subtitles[0], default: false }],
      setDefault: false,
      keepOriginalSubtitles: false
    })
    expect(a).toContain('--no-subtitles')
    expect(a).not.toContain('2:no')
    expect(a).toContain('0:no')
  })
})

describe('buildExtractArgs', () => {
  it('builds a single call for all tracks', () => {
    expect(
      buildExtractArgs('/v/ep.mkv', [
        { trackId: 2, output: '/w/2.ass' },
        { trackId: 3, output: '/w/3.srt' }
      ])
    ).toEqual(['--gui-mode', '/v/ep.mkv', 'tracks', '2:/w/2.ass', '3:/w/3.srt'])
  })
})

/** `mkvmerge -J` 103.0 on an MP4 written by ffmpeg 9: no `codec_id`; `number` is the MP4 track ID. */
const IDENTIFY_MP4 = {
  container: { recognized: true, supported: true, type: 'MP4/QuickTime' },
  tracks: [
    { id: 0, type: 'video', codec: 'MPEG-4p2', properties: { language: 'und', number: 1 } },
    { id: 1, type: 'audio', codec: 'AAC', properties: { language: 'und', number: 2 } },
    { id: 2, type: 'subtitles', codec: 'Timed Text', properties: { language: 'eng', number: 3 } },
    {
      id: 3,
      type: 'subtitles',
      codec: 'Timed Text',
      properties: { language: 'por', number: 4, track_name: 'Brasil' }
    },
    { id: 4, type: 'subtitles', codec: 'VobSub', properties: { language: 'und', number: 6 } },
    { id: 5, type: 'subtitles', codec: 'Something else', properties: { number: 7 } },
    { id: 6, type: 'subtitles', codec: 'Timed Text', properties: { language: 'eng' } }
  ]
}

describe('parseIdentify (MP4)', () => {
  const info = parseIdentify(IDENTIFY_MP4)

  it('marks the file as MP4; Timed Text becomes SRT and keeps the MP4 track ID', () => {
    expect(info.mp4).toBe(true)
    expect(info.subtitles[0]).toEqual({
      id: 2,
      codecId: 'Timed Text',
      format: 'srt',
      streamId: 3,
      language: 'en',
      default: false,
      forced: false
    })
    expect(info.subtitles[1]).toMatchObject({ id: 3, format: 'srt', streamId: 4, name: 'Brasil' })
  })

  it('picture subtitles and unknown codecs are listed as unsupported', () => {
    expect(info.subtitles[2]).toMatchObject({ format: null, unsupported: 'image-based' })
    expect(info.subtitles[3]).toMatchObject({ format: null, unsupported: 'no-parser' })
  })

  it('a Timed Text track without a track ID cannot be extracted', () => {
    expect(info.subtitles[4]).toMatchObject({ format: null, unsupported: 'no-parser' })
  })

  it('a Matroska file is not marked as MP4', () => {
    expect(parseIdentify(IDENTIFY).mp4).toBeUndefined()
  })
})
