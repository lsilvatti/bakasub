import { describe, expect, it } from 'vitest'
import type { LibrarySubtitle, SubtitleTrackInfo } from '@shared/ipc-contract'
import { matchSubtitleTracks } from './library-wizard-handler'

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
