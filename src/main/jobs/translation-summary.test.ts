import { describe, expect, it } from 'vitest'
import { translationSummary } from './translation-summary'

describe('translationSummary', () => {
  it('model, preset and languages frozen in the spec', () => {
    expect(
      translationSummary({
        kind: 'pipeline',
        source: '/a.mkv',
        preset: {
          id: 'p1',
          name: 'Frieren',
          model: 'google/gemini-2.5-flash',
          prompt: 'long',
          glossary: []
        },
        targetLang: 'pt-BR',
        sourceLang: 'ja'
      })
    ).toEqual({
      model: 'google/gemini-2.5-flash',
      preset: { id: 'p1', name: 'Frieren' },
      targetLang: 'pt-BR',
      sourceLang: 'ja'
    })
  })

  it('omits what an old or malformed spec does not have', () => {
    expect(translationSummary({ kind: 'translate', source: '/a.srt' })).toEqual({})
    expect(
      translationSummary({ kind: 'translate', preset: { id: 'p1', model: 42 }, targetLang: '' })
    ).toEqual({})
    expect(translationSummary({ kind: 'translate', preset: null, targetLang: 'en' })).toEqual({
      targetLang: 'en'
    })
  })

  it('nothing for kinds that do not translate', () => {
    expect(translationSummary({ kind: 'extract', source: '/a.mkv' })).toBeUndefined()
    expect(translationSummary({ kind: 'mux', source: '/a.mkv' })).toBeUndefined()
    expect(translationSummary(null)).toBeUndefined()
  })

  it('takes the language of the extracted track when the spec has none', () => {
    const spec = { kind: 'pipeline', source: '/a.mkv', trackId: 2, targetLang: 'pt-BR' }
    const artifacts = {
      extract: {
        files: [
          { trackId: 1, language: 'ja' },
          { trackId: 2, language: 'en' }
        ]
      }
    }
    expect(translationSummary(spec, artifacts)?.sourceLang).toBe('en')
    // The language frozen in the spec wins.
    expect(translationSummary({ ...spec, sourceLang: 'ko' }, artifacts)?.sourceLang).toBe('ko')
  })

  it('leaves the source out before the extraction and for a track without language', () => {
    const spec = { kind: 'pipeline', source: '/a.mkv', trackId: 2 }
    expect(translationSummary(spec, {})).toEqual({})
    expect(translationSummary(spec, { extract: { files: [{ trackId: 2 }] } })).toEqual({})
    expect(translationSummary(spec, null)).toEqual({})
  })

  it('carries the sync risk of a downloaded subtitle', () => {
    const external = (syncRisk: unknown): unknown => ({
      kind: 'pipeline',
      externalSubtitle: { path: '/a.srt', syncRisk }
    })
    expect(translationSummary(external({}))?.syncRisk).toEqual({})
    expect(
      translationSummary(external({ frameRates: { subtitle: 25, video: 23.976 } }))?.syncRisk
    ).toEqual({ frameRates: { subtitle: 25, video: 23.976 } })
    expect(translationSummary(external(undefined))?.syncRisk).toBeUndefined()
  })
})
