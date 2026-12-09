import { describe, expect, it } from 'vitest'
import {
  pickSubtitleSource,
  rankSubtitleSources,
  type EmbeddedTrackLike,
  type LooseSubtitleLike
} from './subtitle-source'

const track = (id: number, over: Partial<EmbeddedTrackLike> = {}): EmbeddedTrackLike => ({
  id,
  format: 'ass',
  forced: false,
  ...over
})
const file = (name: string, over: Partial<LooseSubtitleLike> = {}): LooseSubtitleLike => ({
  path: `/v/${name}`,
  format: 'srt',
  language: null,
  forced: false,
  sdh: false,
  bakasubOutput: false,
  ...over
})
const embedded = (id: number): { origin: 'embedded'; id: number } => ({ origin: 'embedded', id })
const looseOf = (name: string): { origin: 'loose'; path: string } => ({
  origin: 'loose',
  path: `/v/${name}`
})

describe('pickSubtitleSource', () => {
  const prefs = ['en']

  it('(a) video with only VobSub/PGS and a compatible loose file: the file is the source', () => {
    const vobsub = track(2, { format: null, language: 'en' })
    expect(pickSubtitleSource([vobsub], [file('movie.en.srt', { language: 'en' })], prefs)).toEqual(
      looseOf('movie.en.srt')
    )
  })

  it('(b) embedded ja + loose en with "Translate from = en": the loose file wins', () => {
    expect(
      pickSubtitleSource(
        [track(2, { language: 'ja' })],
        [file('movie.en.srt', { language: 'en' })],
        prefs
      )
    ).toEqual(looseOf('movie.en.srt'))
  })

  it('(c) embedded en ASS + loose without advantage: embedded, never the earlier BakaSub output', () => {
    const loose = [
      file('movie.en.srt', { language: 'en' }),
      file('movie.pt-BR.srt', { language: 'pt-BR', bakasubOutput: true }),
      file('movie.en.bakasub.srt', { language: 'en', format: 'ass', bakasubOutput: true })
    ]
    expect(pickSubtitleSource([track(2, { language: 'en' })], loose, prefs)).toEqual(embedded(2))
  })

  it('exact tie (same language, kind and format): the embedded track wins', () => {
    const t = track(5, { language: 'en', format: 'srt' })
    const f = file('movie.en.srt', { language: 'en' })
    expect(pickSubtitleSource([t], [f], prefs)).toEqual(embedded(5))
    // same answer whatever the input order
    expect(rankSubtitleSources([t], [f], prefs)).toEqual([embedded(5), looseOf('movie.en.srt')])
  })

  it('language position beats every other criterion', () => {
    expect(
      pickSubtitleSource(
        [track(2, { language: 'ja' }), track(3, { language: 'en', format: 'srt', forced: true })],
        [],
        ['en']
      )
    ).toEqual(embedded(3))
  })

  it('an unknown language comes after all the preferred ones; en-US matches en', () => {
    expect(
      pickSubtitleSource(
        [track(2), track(3, { language: 'es' })],
        [file('m.en-US.srt', { language: 'en-US' })],
        ['pt', 'en']
      )
    ).toEqual(looseOf('m.en-US.srt'))
  })

  it('full before forced, even when the forced one is ASS', () => {
    expect(
      pickSubtitleSource(
        [track(2, { language: 'en', forced: true }), track(3, { language: 'en', format: 'srt' })],
        [],
        prefs
      )
    ).toEqual(embedded(3))
  })

  it('ASS before SRT, dialogue before signs/songs', () => {
    expect(
      pickSubtitleSource(
        [track(2, { language: 'en', format: 'srt' })],
        [file('m.en.ass', { language: 'en', format: 'ass' })],
        prefs
      )
    ).toEqual(looseOf('m.en.ass'))
    expect(
      pickSubtitleSource(
        [track(2, { language: 'en', name: 'Signs & Songs' }), track(3, { language: 'en' })],
        [],
        prefs
      )
    ).toEqual(embedded(3))
  })

  it('signs are still a last resort', () => {
    expect(pickSubtitleSource([track(3, { language: 'en', name: 'Karaoke' })], [], prefs)).toEqual(
      embedded(3)
    )
  })

  it('more events win among embedded tracks; a loose file does not lose for lacking a count', () => {
    expect(
      pickSubtitleSource(
        [
          track(2, { language: 'en', eventCount: 400 }),
          track(3, { language: 'en', eventCount: 500 })
        ],
        [],
        prefs
      )
    ).toEqual(embedded(3))
  })

  it('loose files tie by SDH (plain first) and then by path', () => {
    const files = [
      file('m.b.en.sdh.srt', { language: 'en', sdh: true }),
      file('m.z.en.srt', { language: 'en' }),
      file('m.a.en.srt', { language: 'en' })
    ]
    expect(rankSubtitleSources([], files, prefs).map((p) => (p as { path: string }).path)).toEqual([
      '/v/m.a.en.srt',
      '/v/m.z.en.srt',
      '/v/m.b.en.sdh.srt'
    ])
  })

  it('never picks an earlier BakaSub output, not even as a last resort', () => {
    expect(
      pickSubtitleSource(
        [track(2, { language: 'pt', name: 'Portuguese (BakaSub)' })],
        [file('m.pt-BR.bakasub.srt', { language: 'pt-BR', bakasubOutput: true })],
        ['pt', 'en']
      )
    ).toBeNull()
  })

  it('an output is listed after every other source', () => {
    const out = file('m.en.bakasub.srt', { language: 'en', bakasubOutput: true })
    expect(rankSubtitleSources([track(2, { language: 'ja' })], [out], prefs)).toEqual([
      embedded(2),
      looseOf('m.en.bakasub.srt')
    ])
  })

  it('nothing translatable: null', () => {
    expect(pickSubtitleSource([track(2, { format: null })], [], prefs)).toBeNull()
    expect(pickSubtitleSource([], [], prefs)).toBeNull()
  })
})
