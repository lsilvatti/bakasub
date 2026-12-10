import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { decodeSubtitle } from '../decode/subtitle-decoder'
import { srtFormat } from './index'
import { parseSrt } from './srt-parser'
import { SubtitleParseError, type RepairOptions, type RepairResult } from '../core/format'
import type { Cue } from '../core/types'
import type { SrtCueData } from './types'

const T1 = '00:00:01,000 --> 00:00:02,000'
const T2 = '00:00:03,000 --> 00:00:04,000'
const T3 = '00:00:05,000 --> 00:00:06,000'

const repair = (src: string, opts?: RepairOptions): RepairResult =>
  srtFormat.serializeRepaired(parseSrt(src), opts)

describe('serializeRepaired: nothing to fix', () => {
  it('leaves canonical file identical with no applied fixes', () => {
    const src = `1\n${T1}\nA\n\n2\n${T2}\nB\n`
    expect(repair(src)).toEqual({ text: src, applied: [] })
  })

  it('preserves file EOL (CRLF)', () => {
    const src = `1\r\n${T1}\r\nA\r\n\r\n2\r\n${T2}\r\nB\r\n`
    expect(repair(src)).toEqual({ text: src, applied: [] })
  })
})

describe('serializeRepaired: automatic fixes', () => {
  it('renumbers missing, duplicate, and out-of-sequence indices to 1..N', () => {
    const r = repair(`${T1}\nA\n\n5\n${T2}\nB\n\n5\n${T3}\nC\n`)
    expect(r.text).toBe(`1\n${T1}\nA\n\n2\n${T2}\nB\n\n3\n${T3}\nC\n`)
    expect(r.applied.map((a) => a.code)).toEqual([
      'SRT_INDEX_MISSING',
      'SRT_INDEX_GAP',
      'SRT_INDEX_DUPLICATE'
    ])
  })

  it('fixes dot separator, padding, and arrow spacing in timing', () => {
    const r = repair('1\n0:00:01.5-->0:00:02.0\nA\n')
    expect(r.text).toBe(`1\n00:00:01,005 --> 00:00:02,000\nA\n`)
    expect(r.applied.map((a) => a.code)).toEqual([
      'SRT_TIME_DOT_SEPARATOR',
      'SRT_TIME_PADDING',
      'SRT_ARROW_SPACING'
    ])
  })

  it('never alters millisecond values when rewriting timing', () => {
    const before = parseSrt('1\n1:2:3,4 --> 1:2:4\nA\n').items[0] as Cue<SrtCueData>
    const after = parseSrt(repair('1\n1:2:3,4 --> 1:2:4\nA\n').text).items[0] as Cue<SrtCueData>
    expect([after.start.ms, after.end.ms]).toEqual([before.start.ms, before.end.ms])
  })

  it('rewrites 75 minutes as 01:15:00 (same instant)', () => {
    const r = repair('1\n00:75:00,000 --> 00:75:01,000\nA\n')
    expect(r.text).toBe('1\n01:15:00,000 --> 01:15:01,000\nA\n')
    expect(r.applied.map((a) => a.code)).toEqual(['SRT_TIME_PADDING'])
  })

  it('inserts blank line between adjacent cues', () => {
    const r = repair(`1\n${T1}\nA\n2\n${T2}\nB\n`)
    expect(r.text).toBe(`1\n${T1}\nA\n\n2\n${T2}\nB\n`)
    expect(r.applied.map((a) => a.code)).toEqual(['SRT_MISSING_BLANK_LINE'])
  })

  it('normalizes mixed EOLs to the dominant EOL', () => {
    const src = `1\r\n${T1}\r\nA\r\nB\n\r\n2\r\n${T2}\nC\r\n`
    const meta = decodeSubtitle(new TextEncoder().encode(src)).meta
    expect(meta.dominantEol).toBe('\r\n')
    const r = srtFormat.serializeRepaired(parseSrt(src, meta))
    expect(r.text).toBe(`1\r\n${T1}\r\nA\r\nB\r\n\r\n2\r\n${T2}\r\nC\r\n`)
    expect(r.applied[0]).toMatchObject({ code: 'SRT_EOL_MIXED' })
  })

  it('strips trailing whitespace on text, timing, and blank lines', () => {
    const r = repair(`1\n${T1}  \nA \nB\t\n \t \n2\n${T2}\nC\n`)
    expect(r.text).toBe(`1\n${T1}\nA\nB\n\n2\n${T2}\nC\n`)
    expect(new Set(r.applied.map((a) => a.code))).toEqual(new Set(['SRT_TRAILING_WS']))
  })

  it('trailing whitespace strip does not alter internal spaces or tags', () => {
    expect(repair(`1\n${T1}\n<i>a  b</i> \n`).text).toBe(`1\n${T1}\n<i>a  b</i>\n`)
  })

  it('preserves space between mid-line tags', () => {
    const src = `1\n${T1}\n<i>Oi</i> <b>você</b>\n{\\an8} <i>tchau</i>\n`
    expect(repair(src)).toEqual({ text: src, applied: [] })
  })

  it('removes leading blank lines at the start of the file', () => {
    expect(repair(`\n\n1\n${T1}\nA\n`).text).toBe(`1\n${T1}\nA\n`)
  })
})

describe('serializeRepaired: report-only items are preserved', () => {
  it('leaves end-before-start, overlap, and empty cue untouched', () => {
    const src = `1\n00:00:05,000 --> 00:00:02,000\nA\n\n2\n00:00:01,000 --> 00:00:03,000\n\n3\n${T3}\nC\n`
    const r = repair(src)
    expect(r.text).toBe(src)
    expect(r.applied).toEqual([])
  })

  it('preserves coordinates with normalized spacing', () => {
    const r = repair(`1\n${T1}    X1:10 X2:20\nA\n`)
    expect(r.text).toBe(`1\n${T1} X1:10 X2:20\nA\n`)
  })
})

describe('serializeRepaired: unparsed blocks', () => {
  const src = `1\n${T1}\nA\n\nsolto\n\n2\n${T2}\nB\n`

  it('keep (default): stays verbatim at original position', () => {
    expect(repair(src)).toEqual({ text: src, applied: [] })
  })

  it('drop: removes block and records it in applied fixes', () => {
    const r = repair(src, { unparsed: 'drop' })
    expect(r.text).toBe(`1\n${T1}\nA\n\n2\n${T2}\nB\n`)
    expect(r.applied).toEqual([
      { code: 'SRT_UNPARSEABLE_BLOCK', ref: { kind: 'block', blockIndex: 1 }, line: 5 }
    ])
  })

  it('numbers cues by output position even with gapped IDs (removed lines)', () => {
    const doc = parseSrt(
      '1\n00:00:01,000 --> 00:00:02,000\nA\n\n2\n00:00:03,000 --> 00:00:04,000\nB\n\n3\n00:00:05,000 --> 00:00:06,000\nC\n'
    )
    const gapped = { ...doc, items: [doc.items[0], doc.items[2]] }
    expect(srtFormat.serializeRepaired(gapped).text).toBe(
      '1\n00:00:01,000 --> 00:00:02,000\nA\n\n2\n00:00:05,000 --> 00:00:06,000\nC\n'
    )
  })

  it('dropping the first item leaves no leading blank lines', () => {
    expect(repair(`lixo\n\n1\n${T1}\nA\n`, { unparsed: 'drop' }).text).toBe(`1\n${T1}\nA\n`)
  })
})

describe('serializeRepaired: properties', () => {
  const lineGen = fc.constantFrom(
    '1',
    '12',
    ' 3 ',
    T1,
    T2,
    '00:00:01.5 --> 00:00:02',
    '00:00:01,000 --> lixo',
    '0:0:1,5-->0:0:2 X1:1',
    'Olá',
    '- Oi',
    '{\\an8}x',
    '<i>t</i>',
    '<i>a</i> <b>b</b>',
    '',
    '   ',
    'texto solto',
    '99',
    'a ',
    '<3',
    '&amp;'
  )
  const eolGen = fc.constantFrom('\n', '\r\n', '\r')
  const doc = fc
    .array(fc.tuple(lineGen, eolGen), { maxLength: 40 })
    .chain((ls) =>
      fc
        .boolean()
        .map((nl) => ls.map(([l, e], k) => l + (k === ls.length - 1 && !nl ? '' : e)).join(''))
    )

  const withDoc = (src: string, fn: (d: ReturnType<typeof parseSrt>) => boolean): boolean => {
    try {
      return fn(parseSrt(src))
    } catch (e) {
      if (e instanceof SubtitleParseError) return true
      throw e
    }
  }

  for (const unparsed of ['keep', 'drop'] as const) {
    it(`idempotent (${unparsed}): repairing the output changes nothing and applies no fixes`, () => {
      fc.assert(
        fc.property(doc, (src) =>
          withDoc(src, (d) => {
            const once = srtFormat.serializeRepaired(d, { unparsed })
            let again
            try {
              again = srtFormat.serializeRepaired(parseSrt(once.text), { unparsed })
            } catch (e) {
              return e instanceof SubtitleParseError
            }
            return again.text === once.text && again.applied.length === 0
          })
        ),
        { numRuns: 400 }
      )
    })
  }

  it('reparsed output has no remaining auto-fixable diagnostics', () => {
    fc.assert(
      fc.property(doc, (src) =>
        withDoc(src, (d) => {
          const out = srtFormat.serializeRepaired(d).text
          return parseSrt(out).diagnostics.every((x) => x.fix !== 'auto')
        })
      ),
      { numRuns: 400 }
    )
  })

  it('preserves cue timecodes and text (only trailing line whitespace may change)', () => {
    const snapshot = (d: ReturnType<typeof parseSrt>): string[] =>
      d.items
        .filter((i): i is Cue<SrtCueData> => i.kind === 'cue')
        .map((c) => {
          const body = c.nodes
            .map((n) => (n.type === 'text' ? n.value : n.type === 'br' ? '\n' : n.raw))
            .join('')
          return `${c.start.ms}|${c.end.ms}|${body.replace(/[ \t]+(?=\n|$)/g, '')}`
        })
    fc.assert(
      fc.property(doc, (src) =>
        withDoc(src, (d) => {
          const repaired = parseSrt(srtFormat.serializeRepaired(d).text)
          return JSON.stringify(snapshot(repaired)) === JSON.stringify(snapshot(d))
        })
      ),
      { numRuns: 400 }
    )
  })

  it('produces uniform EOLs', () => {
    fc.assert(
      fc.property(doc, (src) =>
        withDoc(src, (d) => {
          const out = srtFormat.serializeRepaired(d).text
          return (
            !(/\r\n/.test(out) && /(^|[^\r])\n/.test(out)) &&
            !(/\r(?!\n)/.test(out) && /\n/.test(out.replace(/\r\n/g, '')))
          )
        })
      ),
      { numRuns: 400 }
    )
  })
})
