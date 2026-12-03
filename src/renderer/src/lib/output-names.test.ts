import { describe, expect, it } from 'vitest'
import {
  extractedNames,
  muxedName,
  outputFolder,
  repeatedLanguages,
  stemOf,
  translateOutputNames
} from './output-names'

describe('output names (preview of the Main naming)', () => {
  it('drops a language suffix already in the name', () => {
    expect(stemOf('/v/ep01.mkv')).toBe('ep01')
    expect(stemOf('/v/ep01.en.ass')).toBe('ep01')
    expect(stemOf('/v/Show.S01E01.1080p.WEB.mkv')).toBe('Show.S01E01.1080p.WEB')
  })

  it('translation: the MKV itself, the subtitle or both', () => {
    expect(translateOutputNames('/v/Ep.mkv', 'pt-BR', 'ass', 'mux')).toEqual(['Ep.mkv'])
    expect(translateOutputNames('/v/Ep.mkv', 'pt-BR', 'ass', 'subtitle')).toEqual(['Ep.pt-BR.ass'])
    expect(translateOutputNames('/v/Ep.mkv', 'pt-BR', 'ass', 'both')).toEqual([
      'Ep.mkv',
      'Ep.pt-BR.ass'
    ])
  })

  it('extraction: player names number repeated languages, track names carry the id', () => {
    const tracks = [
      { id: 3, language: 'en', format: 'ass' },
      { id: 4, language: 'en', format: 'srt' },
      { id: 5, language: 'pt-BR', format: 'ass' },
      { id: 6, format: 'srt' }
    ]
    expect(extractedNames('/v/Ep.mkv', tracks, 'player')).toEqual([
      'Ep.en.1.ass',
      'Ep.en.2.srt',
      'Ep.pt-BR.ass',
      'Ep.und.srt'
    ])
    expect(extractedNames('/v/Ep.mkv', tracks.slice(2, 3), 'track')).toEqual(['Ep.5.pt-BR.ass'])
    expect(repeatedLanguages(tracks)).toEqual(['en'])
  })

  it('folder: always the source folder', () => {
    expect(outputFolder('/v/Ep.mkv')).toBe('/v')
  })

  it('mux: the MKV itself, or an MKV next to an MP4', () => {
    expect(muxedName('/v/Ep.mkv')).toBe('Ep.mkv')
    expect(muxedName('/v/Ep.MKV')).toBe('Ep.MKV')
    expect(muxedName('/v/Ep.mp4')).toBe('Ep.mkv')
    expect(translateOutputNames('/v/Ep.en.mkv', 'pt-BR', 'ass', 'both')).toEqual([
      'Ep.en.mkv',
      'Ep.pt-BR.ass'
    ])
  })
})
