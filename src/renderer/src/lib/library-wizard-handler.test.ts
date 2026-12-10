import { describe, expect, it } from 'vitest'
import type { LibrarySubtitle, LooseSubtitleInfo, SubtitleTrackInfo } from '@shared/ipc-contract'
import { matchSubtitleTracks, startForVideo } from './library-wizard-handler'

const track = (o: Partial<SubtitleTrackInfo> & { id: number }): SubtitleTrackInfo => ({
  codecId: 'S_TEXT/ASS',
  format: 'ass',
  default: false,
  forced: false,
  ...o
})
const tag = (o: Partial<LibrarySubtitle>): LibrarySubtitle => ({
  source: 'embedded',
  language: 'en',
  forced: false,
  sdh: false,
  ...o
})

describe('matchSubtitleTracks', () => {
  it('does not pick a forced track when a non-forced tag is clicked', () => {
    const tracks = [
      track({ id: 1, format: null, codecId: 'S_HDMV/PGS', language: 'eng' }),
      track({ id: 2, language: 'eng', forced: true })
    ]
    expect(matchSubtitleTracks(tracks, tag({}))).toEqual([])
  })

  it('picks the forced track when a forced tag is clicked', () => {
    const tracks = [
      track({ id: 1, language: 'eng' }),
      track({ id: 2, language: 'eng', forced: true })
    ]
    expect(matchSubtitleTracks(tracks, tag({ forced: true })).map((t) => t.id)).toEqual([2])
    expect(matchSubtitleTracks(tracks, tag({})).map((t) => t.id)).toEqual([1])
  })

  it.each([
    ['bos', 'bs'],
    ['ice', 'is'],
    ['alb', 'sq']
  ])('matches extra ISO 639-2 code %s', (iso, bcp) => {
    expect(
      matchSubtitleTracks([track({ id: 1, language: iso })], tag({ language: bcp }))
    ).toHaveLength(1)
  })
})

describe('startForVideo', () => {
  const loose = (o: Partial<LooseSubtitleInfo> = {}): LooseSubtitleInfo => ({
    path: '/m/Film.en.srt',
    language: 'en',
    format: 'srt',
    forced: false,
    sdh: false,
    bakasubOutput: false,
    ...o
  })
  const image = track({ id: 1, format: null, codecId: 'S_HDMV/PGS', language: 'eng' })

  it('opens on Preset with the only embedded track', () => {
    expect(
      startForVideo({ subtitles: [track({ id: 3 }), image], looseSubtitles: [] })
    ).toMatchObject({
      step: 'preset',
      trackId: 3,
      subtitle: null,
      trackAuto: true
    })
  })

  it('uses the loose file of a VobSub/PGS-only video without a click', () => {
    const r = startForVideo({ subtitles: [image], looseSubtitles: [loose()] })
    expect(r).toMatchObject({ step: 'preset', trackId: null, trackAuto: true })
    expect(r.subtitle).toMatchObject({ path: '/m/Film.en.srt', origin: 'folder' })
  })

  it('opens on Track when there are several sources', () => {
    expect(
      startForVideo({ subtitles: [track({ id: 3 })], looseSubtitles: [loose()] })
    ).toMatchObject({ step: 'track', trackId: null, subtitle: null, trackAuto: false })
  })

  it('opens on Track with nothing translatable (file and OpenSubtitles are offered there)', () => {
    expect(startForVideo({ subtitles: [image], looseSubtitles: [] }).step).toBe('track')
    expect(
      startForVideo({ subtitles: [image], looseSubtitles: [loose({ bakasubOutput: true })] }).step
    ).toBe('track')
  })
})
