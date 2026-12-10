import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { SubtitleParseError } from '../core/format'
import { analyzeCoverage } from '../core/coverage'
import { applyTranslation, validateTranslation } from '../core/segmentation/reinject'
import { classify, toTranslationUnit } from '../core/segmentation/segmenter'
import { nodesRaw } from '../core/nodes'
import type { Cue, SubtitleDocument } from '../core/types'
import { decodeSubtitle } from '../decode/subtitle-decoder'
import { assFormat } from './index'
import { parseAss } from './ass-parser'
import { repairAss } from './ass-repair'
import { serializeAss } from './ass-serializer'
import type { AssCueData } from './types'

const HEADER = `[Script Info]
Title: Teste
ScriptType: v4.00+
PlayResX: 1280

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Default,Arial,48,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,2,2,10,10,10,1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
`
const FIXTURE = `${HEADER}Dialogue: 0,0:00:01.00,0:00:02.50,Default,Bob,0,0,0,,{\\an8}Olá, {\\i1}mundo{\\i0}\\Ncom, vírgulas, no texto
Comment: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,{nota de tradução} linha comentada
Dialogue: 1,0:00:05.00,0:00:06.00,Default,,0,0,0,karaoke,{\\k20}Ka{\\k30}ra{\\k25}o{\\k40}ke
Dialogue: 2,0:00:07.00,0:00:08.00,Default,,0,0,0,,{\\p1}m 0 0 l 100 0 100 100 0 100{\\p0}
`

const cuesOf = (doc: SubtitleDocument<AssCueData>): Cue<AssCueData>[] =>
  doc.items.filter((i): i is Cue<AssCueData> => i.kind === 'cue')

describe('parseAss: structure', () => {
  const doc = parseAss(FIXTURE)
  const [a, k, d] = cuesOf(doc)

  it('only Dialogue: lines in [Events] become cues; Comment: and other lines stay in leading', () => {
    expect(doc.format).toBe('ass')
    expect(doc.items).toHaveLength(3)
    expect(k.leading).toContain('Comment: 0,0:00:03.00')
    expect(a.leading).toContain('[Script Info]')
  })

  it('parses fields, metadata, and timings', () => {
    expect(a).toMatchObject({
      id: 1,
      style: 'Default',
      actor: 'Bob',
      start: { ms: 1000, raw: '0:00:01.00' },
      end: { ms: 2500 },
      line: 12,
      format: { layer: '0', marginL: '0', effect: '' }
    })
    expect(k.actor).toBeUndefined()
    expect(k.format.effect).toBe('karaoke')
    expect(d.id).toBe(3)
  })

  it('reads Text to the end of the line, preserving commas', () => {
    expect(a.nodes.map((n) => (n.type === 'text' ? n.value : n.raw)).join('')).toBe(
      '{\\an8}Olá, {\\i1}mundo{\\i0}\\Ncom, vírgulas, no texto'
    )
    expect(a.nodes.filter((n) => n.type === 'br')).toHaveLength(1)
  })

  it('round-trips verbatim', () => {
    expect(serializeAss(doc)).toBe(FIXTURE)
  })

  it('produces no diagnostics on a clean fixture', () => {
    expect(doc.diagnostics).toEqual([])
  })
})

describe('parseAss: dialect', () => {
  const ev = 'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Oi\n'
  it('detects SSA from ScriptType v4.00', () => {
    expect(parseAss(`[Script Info]\nScriptType: v4.00\n\n[Events]\n${ev}`).format).toBe('ssa')
  })
  it('detects SSA from [V4 Styles] section without ScriptType', () => {
    expect(parseAss(`[V4 Styles]\nFormat: Name\n\n[Events]\n${ev}`).format).toBe('ssa')
  })
  it('defaults to ASS', () => {
    expect(parseAss(`[Events]\n${ev}`).format).toBe('ass')
  })
  it('SSA: Marked column takes the place of Layer', () => {
    const src = `[Script Info]\nScriptType: v4.00\n[Events]\nFormat: Marked, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: Marked=0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Oi\n`
    expect(cuesOf(parseAss(src))[0].format.layer).toBe('Marked=0')
  })
})

describe('parseAss: Format and malformed events', () => {
  it('uses default columns and warns once when Format: is missing', () => {
    const src = `[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,A\nDialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,B\n`
    const doc = parseAss(src)
    expect(cuesOf(doc)).toHaveLength(2)
    expect(doc.diagnostics.map((x) => [x.code, x.params])).toEqual([
      ['ASS_FORMAT_MISSING', { reason: 'missing' }]
    ])
  })

  it('handles Format: with reordered columns', () => {
    const src = `[Events]\nFormat: Start, End, Text, \nDialogue: x\n`
    // Text is not last: invalid format falls back to defaults (making the event unparseable)
    const doc = (): SubtitleDocument<AssCueData> => parseAss(src)
    expect(doc).toThrow(SubtitleParseError)

    const ok = parseAss(
      `[Events]\nFormat: Start, End, Style, Text\nDialogue: 0:00:01.00,0:00:02.00,Alt,Olá, você\n`
    )
    const c = cuesOf(ok)[0]
    expect(c.style).toBe('Alt')
    expect(c.nodes).toEqual([{ type: 'text', value: 'Olá, você' }])
  })

  it('preserves events with too few columns or unreadable timestamps as bad-event UnparsedBlock verbatim', () => {
    const src = `[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Ok\nDialogue: 0,xx,0:00:02.00,Default,,0,0,0,,Ruim\nDialogue: 0,0:00:01.00\n`
    const doc = parseAss(src)
    const blocks = doc.items.filter((i) => i.kind === 'unparsed')
    expect(blocks).toHaveLength(2)
    expect(blocks[0]).toMatchObject({ reason: 'bad-event', blockIndex: 1, line: 3 })
    expect(doc.diagnostics.filter((x) => x.code === 'ASS_UNPARSEABLE_EVENT')).toHaveLength(2)
    expect(serializeAss(doc)).toBe(src)
    expect(classify(blocks[0])).toEqual({
      status: 'untranslated',
      reason: 'UNTRANSLATED_BAD_EVENT'
    })
  })

  it('only emits diagnostics for non-canonical readable timestamps and end < start', () => {
    const src = `[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:03.5,0:00:02.00,Default,,0,0,0,,Oi\n`
    const doc = parseAss(src)
    expect(doc.diagnostics.map((x) => x.code)).toEqual(['ASS_TIME_FORMAT', 'ASS_END_BEFORE_START'])
    expect(serializeAss(doc)).toBe(src)
  })

  it('throws SubtitleParseError on empty input or missing events', () => {
    expect(() => parseAss('  \n')).toThrowError(SubtitleParseError)
    expect(() => parseAss('[Script Info]\nTitle: x\n')).toThrowError(SubtitleParseError)
  })

  it('treats Dialogue: outside [Events] as trivia', () => {
    const src = `[Fonts]\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,x\n[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,y\n`
    expect(cuesOf(parseAss(src))).toHaveLength(1)
  })
})

describe('mkvextract-style output (BOM + CRLF + Comment: in header)', () => {
  const body = FIXTURE.replace(/\n/g, '\r\n')
  const bytes = Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(body, 'utf8')])
  it('decodes, parses, and round-trips', () => {
    const { text, meta } = decodeSubtitle(bytes)
    expect(meta.bom).toBe(true)
    const doc = assFormat.parse(text, meta)
    expect(cuesOf(doc)).toHaveLength(3)
    expect(assFormat.serialize(doc)).toBe(text)
  })
})

describe('classify / coverage', () => {
  const doc = parseAss(FIXTURE)
  const [a, k, d] = cuesOf(doc)

  it('marks normal text as translatable and converts pairs into <gN>', () => {
    const unit = toTranslationUnit(a)!
    expect(unit.payload).toBe('Olá, <g1>mundo</g1><br/>com, vírgulas, no texto')
    expect(unit.skeleton.head).toHaveLength(1)
  })
  it('classifies drawings as skipped and karaoke as untranslated', () => {
    expect(classify(d)).toEqual({ status: 'skipped', reason: 'SKIPPED_DRAWING' })
    expect(classify(k)).toEqual({ status: 'untranslated', reason: 'UNTRANSLATED_KARAOKE' })
  })
  it('does not treat \\pos and \\p0 as drawings', () => {
    const c = cuesOf(
      parseAss(`[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,D,,0,0,0,,{\\pos(1,2)\\p0}Oi\n`)
    )[0]
    expect(classify(c).status).toBe('translatable')
  })
  it('aggregates new reasons in coverage report', () => {
    const r = analyzeCoverage(doc)
    expect(r.byReason).toEqual({ UNTRANSLATED_KARAOKE: 1, SKIPPED_DRAWING: 1 })
    expect(r.totals).toMatchObject({ translatable: 1, skipped: 1, untranslated: 1 })
  })
  it('reports bad-event in coverage with the ASS cause', () => {
    const r = analyzeCoverage(
      parseAss(
        `[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,D,,0,0,0,,Ok\nDialogue: 0,xx,0:00:02.00,D,,0,0,0,,Ruim\n`
      )
    )
    expect(r.entries[0]).toMatchObject({
      reason: 'UNTRANSLATED_BAD_EVENT',
      cause: 'ASS_UNPARSEABLE_EVENT'
    })
  })
})

describe('translation: ASS reinjection', () => {
  const a = cuesOf(parseAss(FIXTURE))[0]
  const unit = toTranslationUnit(a)!

  it('reconstructs the line with original tags and line breaks', () => {
    const r = applyTranslation(
      a,
      unit,
      'Hello, <g1>world</g1><br/>with, commas, in the text',
      assFormat.lexInline
    )
    expect(r.ok).toBe(true)
    if (!r.ok) return
    const doc = parseAss(FIXTURE)
    const out = serializeAss({ ...doc, items: [r.cue, ...doc.items.slice(1)] })
    expect(out).toContain(
      'Default,Bob,0,0,0,,{\\an8}Hello, {\\i1}world{\\i0}\\Nwith, commas, in the text'
    )
  })
  it('rejects raw \\N, invented {tag}, and comments', () => {
    const lex = assFormat.lexInline
    expect(validateTranslation(unit, 'Hi <g1>x</g1><br/>a\\Nb', lex).map((i) => i.code)).toContain(
      'RAW_NEWLINE'
    )
    expect(
      validateTranslation(unit, 'Hi <g1>{\\b1}x</g1><br/>a', lex).map((i) => i.code)
    ).toContain('INVENTED_TAG')
    expect(
      validateTranslation(unit, 'Hi {nota} <g1>x</g1><br/>a', lex).map((i) => i.code)
    ).toContain('INVENTED_TAG')
  })
  it('MARKER_ORDER: standalone overrides preserve order', () => {
    const c = cuesOf(
      parseAss(`[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,D,,0,0,0,,A {\\an8}B {\\pos(1,2)}C\n`)
    )[0]
    const u = toTranslationUnit(c)!
    expect(u.payload).toBe('A <x1/>B <x2/>C')
    expect(validateTranslation(u, 'A <x1/>B <x2/>C', assFormat.lexInline)).toEqual([])
    expect(
      validateTranslation(u, 'A <x2/>B <x1/>C', assFormat.lexInline).map((i) => i.code)
    ).toEqual(['MARKER_ORDER'])
  })

  describe('intra-word overrides', () => {
    const ev = (body: string): Cue<unknown> =>
      cuesOf(parseAss(`[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,D,,0,0,0,,${body}\n`))[0]
    const apply = (body: string, translated: string): string => {
      const c = ev(body)
      const r = applyTranslation(c, toTranslationUnit(c)!, translated, assFormat.lexInline)
      if (!r.ok) throw new Error(JSON.stringify(r.issues))
      return nodesRaw(r.cue.nodes)
    }

    it('strips them from payload so the model receives clean text', () => {
      const u = toTranslationUnit(ev('{\\fs270\\b1}Ne{\\blur1.5}xt Ti{\\blur3}me'))!
      expect(u.payload).toBe('Next Time')
      expect(u.skeleton.markers).toEqual({})
    })

    it('reinjects them at proportional positions within a word', () => {
      expect(apply('{\\fs270\\b1}Ne{\\blur1.5}xt Ti{\\blur3}me', 'Próxima Vez')).toBe(
        '{\\fs270\\b1}Pr{\\blur1.5}óxima V{\\blur3}ez'
      )
    })

    it('reproduces the original line on identical translation', () => {
      const body = '{\\fs270}Ne{\\blur1.5}xt Ti{\\blur3}me'
      expect(apply(body, 'Next Time')).toBe(body)
    })

    it('keeps adjacent overrides together and in order', () => {
      expect(apply('Ab{\\blur1}{\\c&HFF&}cd', 'Wxyz')).toBe('Wx{\\blur1}{\\c&HFF&}yz')
    })

    it('stays within its segment and never crosses a marker', () => {
      const c = ev('Ab{\\blur1}cdef {\\an8}gh')
      const u = toTranslationUnit(c)!
      expect(u.payload).toBe('Abcdef <x1/>gh')
      expect(apply('Ab{\\blur1}cdef {\\an8}gh', 'X <x1/>longo texto')).toBe(
        'X{\\blur1} {\\an8}longo texto'
      )
    })

    it('still receives the override when the translated segment is empty', () => {
      expect(apply('Ab{\\blur1}cd {\\an8}ef', '<x1/>tudo')).toBe('{\\blur1}{\\an8}tudo')
    })

    it('keeps an override between space and letter as a marker', () => {
      expect(toTranslationUnit(ev('Olá {\\i1}mundo'))!.payload).toBe('Olá <x1/>mundo')
    })
  })

  describe('vertical text (one letter per \\N)', () => {
    // Real sign (Azumanga Daioh S01E01, "KAA Edited" track): "All you can eat" laid out vertically.
    const HEAD = '{\\fnGomo\\fs60\\pos(40.5,1035)}'
    const BODY = `${HEAD}A\\Nl\\Nl\\N\\Ny\\No\\Nu\\N\\Nc\\Na\\Nn\\N\\Ne\\Na\\Nt`
    const ev = (body: string): Cue<unknown> =>
      cuesOf(parseAss(`[Events]\nDialogue: 0,0:18:04.00,0:18:09.00,D,,0,0,0,,${body}\n`))[0]
    const lex = assFormat.lexInline

    it('gives the model the whole phrase without <br/>', () => {
      const u = toTranslationUnit(ev(BODY))!
      expect(u.payload).toBe('All you can eat')
      expect(u.skeleton.brs).toEqual([])
      expect(u.skeleton.vertical).toBeDefined()
    })

    it('reinjects the translation vertically with any length and intact tags', () => {
      const c = ev(BODY)
      const u = toTranslationUnit(c)!
      expect(validateTranslation(u, 'Rodízio livre', lex)).toEqual([])
      const r = applyTranslation(c, u, 'Rodízio livre', lex)
      expect(r.ok).toBe(true)
      if (!r.ok) return
      expect(nodesRaw(r.cue.nodes)).toBe(`${HEAD}R\\No\\Nd\\Ní\\Nz\\Ni\\No\\N\\Nl\\Ni\\Nv\\Nr\\Ne`)
    })

    it('reproduces the original line on identical translation', () => {
      const c = ev(BODY)
      const r = applyTranslation(c, toTranslationUnit(c)!, 'All you can eat', lex)
      expect(r.ok && nodesRaw(r.cue.nodes)).toBe(BODY)
    })

    it('collapses extra spaces in the translation into a single blank line', () => {
      const c = ev(BODY)
      const r = applyTranslation(c, toTranslationUnit(c)!, '  Só   isso ', lex)
      expect(r.ok && nodesRaw(r.cue.nodes)).toBe(`${HEAD}S\\Nó\\N\\Ni\\Ns\\Ns\\No`)
    })

    it('rejects <br/> or \\N produced by the model', () => {
      const u = toTranslationUnit(ev(BODY))!
      expect(validateTranslation(u, 'Coma<br/>à vontade', lex).map((i) => i.code)).toEqual([
        'BR_COUNT_MISMATCH'
      ])
      expect(validateTranslation(u, 'C\\No\\Nm\\Na', lex).map((i) => i.code)).toEqual([
        'RAW_NEWLINE'
      ])
    })

    it('does not treat regular multi-line cues as vertical text', () => {
      expect(toTranslationUnit(ev('Oi\\Ntudo bem?'))!.skeleton.vertical).toBeUndefined()
      expect(toTranslationUnit(ev('A\\NB'))!.payload).toBe('A<br/>B')
      expect(toTranslationUnit(ev('A\\N{\\i1}B\\NC'))!.skeleton.vertical).toBeUndefined()
    })
  })
})

describe('ASS repair', () => {
  it('normalizes mixed EOLs to the dominant one and nothing else', () => {
    const src = FIXTURE.replace(/\n/g, '\r\n').replace('\r\nComment', '\nComment')
    const doc = parseAss(src)
    expect(doc.diagnostics.map((x) => x.code)).toContain('ASS_EOL_MIXED')
    const r = repairAss(doc)
    expect(r.text).toBe(FIXTURE.replace(/\n/g, '\r\n'))
    expect(r.applied).toEqual([{ code: 'ASS_EOL_MIXED', line: 1 }])
  })
  it('leaves a clean file identical and idempotent', () => {
    const doc = parseAss(FIXTURE)
    const r = repairAss(doc)
    expect(r.text).toBe(FIXTURE)
    expect(r.applied).toEqual([])
  })
  it('does not modify non-canonical timestamps', () => {
    const src = `[Events]\nDialogue: 0,0:00:03.5,0:00:02.00,D,,0,0,0,,  Oi  \n`
    expect(repairAss(parseAss(src)).text).toBe(src)
  })
  it("unparsed: 'drop' removes the line without leaving a blank line", () => {
    const src = `[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,D,,0,0,0,,Ok\nDialogue: 0,xx,0:00:02.00,D,,0,0,0,,Ruim\nDialogue: 0,0:00:03.00,0:00:04.00,D,,0,0,0,,Fim\n`
    const r = repairAss(parseAss(src), { unparsed: 'drop' })
    expect(r.text).toBe(
      `[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,D,,0,0,0,,Ok\nDialogue: 0,0:00:03.00,0:00:04.00,D,,0,0,0,,Fim\n`
    )
    expect(r.applied.map((x) => x.code)).toEqual(['ASS_UNPARSEABLE_EVENT'])
  })

  describe("unparsed: 'drop' preserves trivia of the dropped event", () => {
    const OK1 = 'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Um'
    const OK2 = 'Dialogue: 0,0:00:03.00,0:00:04.00,Default,,0,0,0,,Dois'
    const BAD = 'Dialogue: 0,xx,0:00:02.00,Default,,0,0,0,,Ruim'
    const FONTS = '[Fonts]\nfontname: a.ttf\n!!!!\n\n'
    const drop = (src: string): string => repairAss(parseAss(src), { unparsed: 'drop' }).text

    it('first event: keeps [Script Info], [V4+ Styles], [Fonts], and Format:', () => {
      const head = HEADER.replace('[Events]', `${FONTS}[Events]`)
      expect(drop(`${head}${BAD}\n${OK1}\n`)).toBe(`${head}${OK1}\n`)
    })
    it('first and only event dropped: moves header to trailing', () => {
      const src = `${HEADER}Comment: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,c\n${BAD}\n${OK1}\n`
      const parsed = parseAss(src)
      // Only the bad event remains; header and Comment live in its leading trivia.
      const d = { ...parsed, items: parsed.items.slice(0, 1) }
      expect(repairAss(d, { unparsed: 'drop' }).text).toBe(
        `${HEADER}Comment: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,c\n`
      )
    })
    it('middle event: keeps preceding Comment: and section without extra blank line', () => {
      const src = `${HEADER}${OK1}\nComment: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,nota\n; obs\n${BAD}\n${OK2}\n`
      expect(drop(src)).toBe(
        `${HEADER}${OK1}\nComment: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,nota\n; obs\n${OK2}\n`
      )
    })
    it('consecutive bad events accumulate trivia from all of them', () => {
      const src = `${HEADER}${OK1}\n; a\n${BAD}\n; b\n${BAD}\n${OK2}\n`
      expect(drop(src)).toBe(`${HEADER}${OK1}\n; a\n; b\n${OK2}\n`)
    })
    it('last event: moves trivia to the end of the file', () => {
      expect(drop(`${HEADER}${OK1}\n; fim\n${BAD}\n`)).toBe(`${HEADER}${OK1}\n; fim\n`)
      expect(drop(`${HEADER}${OK1}\n${BAD}\n\n[Fonts]\n`)).toBe(`${HEADER}${OK1}\n\n[Fonts]\n`)
    })
    it('last event without trailing EOL: does not append EOL', () => {
      expect(drop(`${HEADER}${OK1}\n${BAD}`)).toBe(`${HEADER}${OK1}`)
    })
    it('normalizes EOL of inherited trivia', () => {
      const src = `${HEADER}${BAD}\n${OK1}\n`
        .replace(/\n/g, '\r\n')
        .replace('\r\n[Events]', '\n[Events]')
      expect(drop(src)).toBe(`${HEADER}${OK1}\n`.replace(/\n/g, '\r\n'))
    })
    it('\\r before and \\n after a dropped event do not merge into a single \\r\\n', () => {
      expect(drop(`[Events]\n${OK1}\r${BAD}\n\n`)).toBe(`[Events]\n${OK1}\n\n`)
    })
  })
})

describe('property: serialize(parse(s)) === s', () => {
  const piece = fc.constantFrom(
    'Dialogue: 0,0:00:01.00,0:00:02.00,Default,Bob,0,0,0,,Olá, {\\i1}x{\\i0}\\Ny',
    'Dialogue: 0,0:00:0x.00,0:00:02.00,Default,,0,0,0,,ruim',
    'Dialogue: 1,0:00:01.5,0:00:02.00,Default,,0,0,0,fx,{\\k20}ka{',
    'Dialogue: 0,0:00:01.00',
    'Dialogue:',
    'Comment: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{c}',
    '[Events]',
    '[Script Info]',
    'ScriptType: v4.00',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    'Format: Start, End, Text, Style',
    '; comentário',
    '',
    '   ',
    '{\\p1}m 0 0{\\p0}',
    'ü\u0000{}\\'
  )
  const eol = fc.constantFrom('\n', '\r\n', '\r')
  const doc = fc
    .tuple(fc.array(fc.tuple(piece, eol), { maxLength: 30 }), fc.string({ maxLength: 8 }))
    .map(
      ([lines, tail]) =>
        '[Events]\nDialogue: 0,0:00:01.00,0:00:02.00,D,,0,0,0,,x\n' +
        lines.map(([l, e]) => l + e).join('') +
        tail
    )

  it('reproduces the original for any parseable input', () => {
    fc.assert(
      fc.property(doc, (s) => {
        const d = parseAss(s)
        expect(serializeAss(d)).toBe(s)
        // repair does not throw and is idempotent
        const r = repairAss(d)
        expect(repairAss(parseAss(r.text)).text).toBe(r.text)
      }),
      { numRuns: 400 }
    )
  })

  it("unparsed: 'drop' removes exactly the lines of dropped events", () => {
    const lines = (s: string): string[] => s.split(/\r\n|\r|\n/)
    fc.assert(
      fc.property(doc, (s) => {
        const d = parseAss(s)
        const dropped = new Set(d.items.filter((i) => i.kind === 'unparsed').map((i) => i.line))
        const expected = lines(s).filter((_, i) => !dropped.has(i + 1))
        expect(lines(repairAss(d, { unparsed: 'drop' }).text)).toEqual(expected)
      }),
      { numRuns: 400 }
    )
  })
})
