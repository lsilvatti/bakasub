import { describe, expect, it } from 'vitest'
import type { SubtitleTrack } from '../media/mkv-probe'
import { selectExtractTracks, selectTranslationSource } from './track-selection'

const t = (id: number, over: Partial<SubtitleTrack> = {}): SubtitleTrack => ({
  id,
  codecId: 'S_TEXT/ASS',
  format: 'ass',
  default: false,
  forced: false,
  ...over
})

describe('selectTranslationSource', () => {
  const prefs = ['en']
  it('prioritizes preferred language above all else', () => {
    const r = selectTranslationSource(
      [t(2, { language: 'ja' }), t(3, { language: 'en', format: 'srt' })],
      [],
      prefs
    )
    expect(r).toEqual({ origin: 'embedded', id: 3 })
  })
  it('respects preference list order and matches regional variants to primary tags', () => {
    const r = selectTranslationSource(
      [t(2, { language: 'es' }), t(3, { language: 'en-US' })],
      [],
      ['pt', 'en', 'es']
    )
    expect(r).toEqual({ origin: 'embedded', id: 3 })
  })
  it('prefers ASS over SRT, non-forced, non-sign/song/karaoke, and higher event count', () => {
    const tracks = [
      t(2, { language: 'en', format: 'srt', codecId: 'S_TEXT/UTF8', eventCount: 900 }),
      t(3, { language: 'en', name: 'Signs & Songs', eventCount: 50 }),
      t(4, { language: 'en', forced: true, eventCount: 30 }),
      t(5, { language: 'en', eventCount: 400 }),
      t(6, { language: 'en', eventCount: 500 })
    ]
    expect(selectTranslationSource(tracks, [], prefs)).toEqual({ origin: 'embedded', id: 6 })
  })
  it('falls back to signs/karaoke tracks only as a last resort', () => {
    expect(selectTranslationSource([t(3, { language: 'en', name: 'Karaoke' })], [], prefs)).toEqual(
      {
        origin: 'embedded',
        id: 3
      }
    )
  })
  it('returns a reason when no supported subtitle track exists', () => {
    expect(
      selectTranslationSource(
        [t(2, { format: null, unsupported: 'image-based', codecId: 'S_HDMV/PGS' })],
        [],
        prefs
      )
    ).toEqual({ reason: 'no-supported-track' })
    expect(selectTranslationSource([], [], prefs)).toEqual({ reason: 'no-subtitle-track' })
  })
  it('still selects the best track when no preferred language is available', () => {
    expect(selectTranslationSource([t(2, { language: 'ja' }), t(3)], [], prefs)).toEqual({
      origin: 'embedded',
      id: 2
    })
  })
})

describe('selectExtractTracks', () => {
  it('returns all supported text tracks in order', () => {
    expect(
      selectExtractTracks([
        t(4),
        t(2, { format: null, unsupported: 'image-based' }),
        t(3, { format: 'srt' })
      ])
    ).toEqual({ trackIds: [3, 4] })
  })
  it('returns a reason when no extractable track exists', () => {
    expect(selectExtractTracks([t(2, { format: null, unsupported: 'no-parser' })])).toEqual({
      reason: 'no-supported-track'
    })
  })
})
