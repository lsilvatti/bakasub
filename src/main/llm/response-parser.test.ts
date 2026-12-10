import { describe, expect, it } from 'vitest'
import { extractJsonObject, parseTranslations } from './response-parser'

describe('extractJsonObject', () => {
  it('parses raw JSON', () => {
    expect(extractJsonObject('{"1":"a"}')).toEqual({ '1': 'a' })
  })
  it('extracts JSON inside ```json fences with surrounding text', () => {
    expect(extractJsonObject('Claro!\n```json\n{"1": "a}b"}\n```\nPronto')).toEqual({ '1': 'a}b' })
  })
  it('extracts first balanced object, ignoring braces inside strings and escapes', () => {
    expect(extractJsonObject('x {"1":"a \\"{\\" b","2":"}"} y {"3":"z"}')).toEqual({
      '1': 'a "{" b',
      '2': '}'
    })
  })
  it('returns null when no usable JSON object is found', () => {
    expect(extractJsonObject('sem json')).toBeNull()
    expect(extractJsonObject('{"1": "aberto')).toBeNull()
    expect(extractJsonObject('[1,2]')).toBeNull()
  })
})

describe('parseTranslations', () => {
  it('separates valid values, missing ids, and extra keys', () => {
    const r = parseTranslations('{"1":"a","2":5,"9":"x"}', [1, 2, 3])
    expect(r).toEqual({
      ok: true,
      values: new Map([[1, 'a']]),
      missing: [2, 3],
      extra: ['9'],
      truncated: false
    })
  })
  it('reports invalid JSON', () => {
    expect(parseTranslations('oops', [1])).toEqual({ ok: false, problem: 'no JSON object' })
  })

  // Real Nemotron 3 Super responses (finish=length, 2026-11-23), anonymized text.
  describe('truncated JSON', () => {
    it('recovers a complete entry before truncation (missing closing brace)', () => {
      const r = parseTranslations('{"344":"Isso é uma frase completa!"', [344])
      expect(r).toEqual({
        ok: true,
        values: new Map([[344, 'Isso é uma frase completa!']]),
        missing: [],
        extra: [],
        truncated: true
      })
    })
    it('accepts earlier complete entries and leaves truncated entries missing', () => {
      const content = '{\n  "95": "Primeira linha.",\n  "96": "Com \\"aspas\\" e \\n",\n  "97": "E'
      const r = parseTranslations(content, [95, 96, 97, 98])
      expect(r).toEqual({
        ok: true,
        values: new Map([
          [95, 'Primeira linha.'],
          [96, 'Com "aspas" e \n']
        ]),
        missing: [97, 98],
        extra: [],
        truncated: true
      })
    })
    it.each([['{"96": "E'], ['{"198":'], ['{"333":"']])(
      'fails with descriptive problem when no entry is complete (%s)',
      (content) => {
        expect(parseTranslations(content, [96])).toEqual({
          ok: false,
          problem: 'malformed or truncated JSON with no complete entry'
        })
      }
    )
  })

  it('reports empty content separately (reasoning exhausted output)', () => {
    expect(parseTranslations('', [1])).toEqual({ ok: false, problem: 'empty content' })
    expect(parseTranslations('  \n', [1])).toEqual({ ok: false, problem: 'empty content' })
  })

  describe('unsupported formats', () => {
    it('rejects a top-level array of objects with a descriptive problem', () => {
      expect(parseTranslations('[{"id":1,"text":"a"}]', [1])).toEqual({
        ok: false,
        problem: 'top-level JSON array (expected an object)'
      })
      expect(parseTranslations('```json\n[{"id":1,"text":"a"}]\n```', [1])).toEqual({
        ok: false,
        problem: 'top-level JSON array (expected an object)'
      })
    })
    it('marks expected ids as missing and wrapper key as extra for wrapped objects', () => {
      expect(parseTranslations('{"translations":{"1":"a"}}', [1])).toEqual({
        ok: true,
        values: new Map(),
        missing: [1],
        extra: ['translations'],
        truncated: false
      })
    })
  })
})
