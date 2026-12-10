import fc from 'fast-check'
import { describe, expect, it, vi } from 'vitest'
import { assFormat } from '../../ass'
import { srtFormat } from '../../srt'
import { tokenizePayload } from './payload-codec'
import { nodesRaw } from '../nodes'
import type { Cue } from '../types'
import { applyTranslation, validateTranslation } from './reinject'
import { toTranslationUnit } from './segmenter'

const lex = srtFormat.lexInline
const T = '00:00:01,000 --> 00:00:02,000'
const cueOf = (body: string): Cue<unknown> =>
  srtFormat.parse(`1\n${T}\n${body}\n`).items[0] as Cue<unknown>

function translate(
  body: string,
  translated: string
): {
  cue: Cue<unknown>
  unit: NonNullable<ReturnType<typeof toTranslationUnit>>
  result: ReturnType<typeof applyTranslation<unknown>>
} {
  const cue = cueOf(body)
  const unit = toTranslationUnit(cue)!
  return { cue, unit, result: applyTranslation(cue, unit, translated, lex) }
}
const issuesOf = (body: string, translated: string): string[] => {
  const r = translate(body, translated).result
  return r.ok ? [] : r.issues.map((i) => (i.id ? `${i.code}:${i.id}` : i.code))
}

describe('applyTranslation: success', () => {
  it('reapplies original tags on standard translation', () => {
    const { result } = translate(
      '{\\an8}Olá <i>mundo</i>, tudo bem?',
      'Hello <g1>world</g1>, how are you?'
    )
    expect(result.ok && nodesRaw(result.cue.nodes)).toBe('{\\an8}Hello <i>world</i>, how are you?')
  })

  it('allows the model to reorder words and markers', () => {
    const { result } = translate('<i>A</i> e <b>B</b>', '<g2>B</g2> and <g1>A</g1>')
    expect(result.ok && nodesRaw(result.cue.nodes)).toBe('<b>B</b> and <i>A</i>')
  })

  it('restores boundary tags wrapping the entire cue intact', () => {
    const { result } = translate('<i>Hello</i>', 'Olá')
    expect(result.ok && nodesRaw(result.cue.nodes)).toBe('<i>Olá</i>')
  })

  it('preserves the original EOL for each line break', () => {
    const cue = srtFormat.parse(`1\r\n${T}\r\n- Oi\r\n- Olá\r\n`).items[0] as Cue<unknown>
    const unit = toTranslationUnit(cue)!
    const r = applyTranslation(cue, unit, '- Hi<br/>- Hello', lex)
    expect(r.ok && nodesRaw(r.cue.nodes)).toBe('- Hi\r\n- Hello')
  })

  it('preserves timecodes, leading, line, and format', () => {
    const { cue, result } = translate('Olá', 'Hi')
    expect(result.ok).toBe(true)
    if (result.ok) {
      expect({ ...result.cue, nodes: null }).toEqual({ ...cue, nodes: null })
    }
  })

  it('does not trim: whitespace policy is left to the caller', () => {
    const { result } = translate('Olá', ' Hi ')
    expect(result.ok && nodesRaw(result.cue.nodes)).toBe(' Hi ')
  })

  it('treats < > & and entities in translation as plain text', () => {
    const { result } = translate('Tom &amp; Jerry', 'Tom &amp; Jerry <3 a < b')
    expect(result.ok && nodesRaw(result.cue.nodes)).toBe('Tom &amp; Jerry <3 a < b')
  })
})

describe('validation: rejected inputs', () => {
  const body = '<i>A</i> {\\i1}b{\\i0}\nlinha dois'

  it('rejects missing markers', () => {
    expect(issuesOf('Olá <i>mundo</i>', 'Hello world')).toEqual(['MISSING_MARKER:1'])
    expect(issuesOf('Olá {\\i1}mundo{\\i0} fim', 'Hello <x1/>world fim')).toEqual([
      'MISSING_MARKER:2'
    ])
  })

  it('rejects unknown markers', () => {
    expect(issuesOf('Olá <i>mundo</i>', '<g1>Hello</g1> <x9/>')).toEqual(['UNEXPECTED_MARKER:9'])
    expect(issuesOf('Olá <i>mundo</i>', '<g7>Hello</g7>')).toContain('UNEXPECTED_MARKER:7')
  })

  it('rejects duplicate markers', () => {
    expect(issuesOf('Olá {\\i1}mundo{\\i0} fim', '<x1/> a <x1/> b <x2/>')).toEqual([
      'DUPLICATE_MARKER:1'
    ])
  })

  it('rejects unmatched closing, crossing, and inverted order', () => {
    expect(issuesOf('a <i>b</i> <b>c</b>', '</g1>x<g1> <g2>y</g2>')).toContain('BAD_NESTING:1')
    expect(issuesOf('a <i>b</i> <b>c</b>', '<g1>x<g2>y</g1></g2>')).toContain('BAD_NESTING:1')
  })

  it('rejects mismatched <br/> count', () => {
    expect(issuesOf('- Oi\n- Olá', '- Hi - Hello')).toEqual(['BR_COUNT_MISMATCH'])
    expect(issuesOf('Oi', 'Hi<br/>there')).toEqual(['BR_COUNT_MISMATCH'])
  })

  it('rejects raw newlines in translation', () => {
    expect(issuesOf('Olá', 'Hi\nthere')).toEqual(['RAW_NEWLINE'])
    expect(issuesOf('Olá', 'Hi\r\nthere')).toEqual(['RAW_NEWLINE'])
  })

  it('rejects tags invented by the model', () => {
    expect(issuesOf('Olá', '<i>Hi</i>')).toEqual(['INVENTED_TAG'])
    expect(issuesOf('Olá', '{\\an8}Hi')).toEqual(['INVENTED_TAG'])
  })

  it('rejects empty translation', () => {
    expect(issuesOf('Olá', '')).toEqual(['EMPTY_TRANSLATION'])
    expect(issuesOf('Olá', '   ')).toEqual(['EMPTY_TRANSLATION'])
  })

  it('treats markers with altered syntax as missing', () => {
    expect(issuesOf('Olá <i>mundo</i>', '<G1>Hello</G1>')).toEqual(['MISSING_MARKER:1'])
    expect(issuesOf('Olá <i>mundo</i>', '< g1>Hello</g1 >')).toEqual(['MISSING_MARKER:1'])
  })

  it('does not return a partial cue on failure', () => {
    const r = translate('Olá <i>mundo</i>', 'Hello').result
    expect(r.ok).toBe(false)
  })

  it('exposes the same issues via validateTranslation without building the cue', () => {
    const unit = toTranslationUnit(cueOf('Olá <i>mundo</i>'))!
    expect(validateTranslation(unit, 'Hello', lex)).toEqual([{ code: 'MISSING_MARKER', id: 1 }])
    expect(validateTranslation(unit, '<g1>Hello</g1>', lex)).toEqual([])
  })

  void body
})

describe('properties', () => {
  const piece = fc.constantFrom(
    'Olá',
    ' ',
    '- ',
    '<i>',
    '</i>',
    '<b>',
    '</b>',
    '{\\an8}',
    '{\\i1}',
    '\n',
    '\r\n',
    'mundo',
    '<font color="red">',
    '</font>',
    '♪',
    '1',
    '&amp;',
    '<3',
    'a < b',
    '{laughs}'
  )
  const body = fc.array(piece, { minLength: 1, maxLength: 14 }).map((p) => p.join(''))

  /** Bodies whose cue is translatable and passes the lexer without becoming an unparsed block. */
  const withUnit = (
    b: string,
    fn: (cue: Cue<unknown>, unit: NonNullable<ReturnType<typeof toTranslationUnit>>) => boolean
  ): boolean => {
    let cue: Cue<unknown>
    try {
      const item = srtFormat.parse(`1\n${T}\n${b}\n`).items[0]
      if (item.kind !== 'cue') return true
      cue = item
    } catch {
      return true
    }
    const unit = toTranslationUnit(cue)
    return unit ? fn(cue, unit) : true
  }

  it('identity: translating with the original payload reproduces the cue', () => {
    fc.assert(
      fc.property(body, (b) =>
        withUnit(b, (cue, unit) => {
          const r = applyTranslation(cue, unit, unit.payload, srtFormat.lexInline)
          return (
            r.ok &&
            nodesRaw(r.cue.nodes) === nodesRaw(cue.nodes) &&
            JSON.stringify(r.cue.nodes) === JSON.stringify(cue.nodes)
          )
        })
      ),
      { numRuns: 600 }
    )
  })

  it('editing only text never alters tags, line breaks, timecodes, or trivia', () => {
    const word = fc.constantFrom('X', 'tradução', 'a b', '日本', '1', ' x ')
    fc.assert(
      fc.property(body, word, (b, w) =>
        withUnit(b, (cue, unit) => {
          const edited = tokenizePayload(unit.payload)
            .map((t) =>
              t.t === 'text'
                ? w
                : t.t === 'open'
                  ? `<g${t.id}>`
                  : t.t === 'close'
                    ? `</g${t.id}>`
                    : t.t === 'x'
                      ? `<x${t.id}/>`
                      : '<br/>'
            )
            .join('')
          const r = applyTranslation(cue, unit, edited, srtFormat.lexInline)
          if (!r.ok) return false
          const nonText = (c: Cue<unknown>): string =>
            JSON.stringify(c.nodes.filter((n) => n.type !== 'text'))
          return (
            nonText(r.cue) === nonText(cue) &&
            r.cue.start === cue.start &&
            r.cue.end === cue.end &&
            r.cue.leading === cue.leading &&
            r.cue.format === cue.format &&
            r.cue.id === cue.id
          )
        })
      ),
      { numRuns: 600 }
    )
  })

  it('never contains raw newlines in the payload', () => {
    fc.assert(fc.property(body, (b) => withUnit(b, (_c, unit) => !/[\r\n]/.test(unit.payload))))
  })
})

describe('intra-word overrides: grapheme boundaries', () => {
  const ASS_HEAD =
    '[Script Info]\nScriptType: v4.00+\n\n[Events]\n' +
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n'
  const assCue = (body: string): Cue<unknown> =>
    assFormat.parse(`${ASS_HEAD}Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,${body}\n`)
      .items[0] as Cue<unknown>
  const OVERRIDE = '{\\blur3}'

  /** Applies the translation and returns raw nodes, asserting every text node is well-formed UTF-16. */
  const applyAss = (body: string, translated: string): ReturnType<typeof nodesRaw> => {
    const cue = assCue(body)
    const unit = toTranslationUnit(cue)!
    const r = applyTranslation(cue, unit, translated, assFormat.lexInline)
    if (!r.ok) throw new Error(r.issues.map((i) => i.code).join())
    for (const n of r.cue.nodes) if (n.type === 'text') expect(n.value.isWellFormed()).toBe(true)
    expect(r.cue.nodes.filter((n) => n.type === 'tag')).toHaveLength(1)
    return nodesRaw(r.cue.nodes)
  }

  it('does not split surrogate pairs (CJK Ext B) at proportional position', () => {
    // Ratio 0.5 over 6 UTF-16 code units would land at index 3, mid-surrogate of the 2nd ideograph.
    const raw = applyAss(`ab${OVERRIDE}cd`, '𠮷𠮷𠮷')
    expect(raw).toBe(`𠮷𠮷${OVERRIDE}𠮷`)
  })

  it('does not split emoji or ZWJ sequences when there are no letters on both sides', () => {
    const family = '👨‍👩‍👧'
    const raw = applyAss(`ab${OVERRIDE}cd`, `${family}${family}`)
    expect([`${family}${OVERRIDE}${family}`, `${OVERRIDE}${family}${family}`]).toContain(raw)
  })

  it('NFD: does not separate base letter from combining mark', () => {
    const nfd = 'cafe\u0301s'
    // Proportional position (3) falls between 'e' and the combining mark; the valid boundary is before 'e'.
    const raw = applyAss(`ca${OVERRIDE}fe`, nfd)
    expect(raw).toBe(`caf${OVERRIDE}e\u0301s`)
    expect(raw.includes(`e${OVERRIDE}\u0301`)).toBe(false)
  })

  it('NFD without letter boundary: falls back to a grapheme boundary', () => {
    const raw = applyAss(`a${OVERRIDE}b`, 'e\u0301')
    expect(raw).not.toContain(`e${OVERRIDE}\u0301`)
  })

  it('NFC continues positioning within the word', () => {
    expect(applyAss(`Ti${OVERRIDE}me`, 'Tempo')).toBe(`Tem${OVERRIDE}po`)
  })

  it('skips Intl.Segmenter when there is no intra-word override', () => {
    const spy = vi.spyOn(Intl.Segmenter.prototype, 'segment')
    try {
      const cue = assCue('Olá {\\an8}mundo')
      const unit = toTranslationUnit(cue)!
      expect(unit.skeleton.inline).toHaveLength(0)
      spy.mockClear()
      const r = applyTranslation(cue, unit, 'Hello <x1/>world', assFormat.lexInline)
      expect(r.ok).toBe(true)
      expect(spy).not.toHaveBeenCalled()
    } finally {
      spy.mockRestore()
    }
  })
})
