import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { analyzeEol } from './eol'
import { DETECT_SAMPLE_BYTES, decodeSubtitle } from './subtitle-decoder'

const utf8 = (s: string): Uint8Array => new TextEncoder().encode(s)
const bytes = (...b: number[]): Uint8Array => Uint8Array.from(b)

describe('decodeSubtitle: BOM', () => {
  it('UTF-8 with BOM: strips BOM and records bom=true', () => {
    const r = decodeSubtitle(Uint8Array.from([0xef, 0xbb, 0xbf, ...utf8('1\nOlá')]))
    expect(r.text).toBe('1\nOlá')
    expect(r.meta).toMatchObject({ encoding: 'utf-8', bom: true, confidence: null })
  })

  it('UTF-16 LE with BOM', () => {
    const body = Buffer.from('Olá ação', 'utf16le')
    const r = decodeSubtitle(Uint8Array.from([0xff, 0xfe, ...body]))
    expect(r.text).toBe('Olá ação')
    expect(r.meta).toMatchObject({ encoding: 'utf-16le', bom: true })
  })

  it('UTF-16 BE with BOM', () => {
    const le = Buffer.from('Olá ação', 'utf16le')
    const be = Buffer.from(le).swap16()
    const r = decodeSubtitle(Uint8Array.from([0xfe, 0xff, ...be]))
    expect(r.text).toBe('Olá ação')
    expect(r.meta).toMatchObject({ encoding: 'utf-16be', bom: true })
  })

  it('duplicate BOM: preserves the second U+FEFF instead of stripping it', () => {
    const r = decodeSubtitle(Uint8Array.from([0xef, 0xbb, 0xbf, 0xef, 0xbb, 0xbf, 0x41]))
    expect(r.text).toBe('﻿A')
  })
})

describe('decodeSubtitle: without BOM', () => {
  it('decodes strict UTF-8, including pure ASCII', () => {
    expect(decodeSubtitle(utf8('Não há ação 🎌')).meta).toMatchObject({
      encoding: 'utf-8',
      confidence: null,
      bom: false
    })
    expect(decodeSubtitle(utf8('plain ascii')).meta.encoding).toBe('utf-8')
  })

  it('decodes Latin-1/windows-1252 (legacy pt-BR) correctly', () => {
    const r = decodeSubtitle(
      Buffer.from('Não há ação, você está aí? “aspas”\n'.replace(/[“”]/g, '"'), 'latin1')
    )
    expect(r.text).toBe('Não há ação, você está aí? "aspas"\n')
    expect(r.meta.encoding).toBe('windows-1252')
    expect(r.meta.confidence).toBeGreaterThanOrEqual(0)
    expect(r.meta.confidence).toBeLessThanOrEqual(1)
  })

  it('decodes curly quotes 0x93/0x94 as windows-1252, not Latin-1', () => {
    const r = decodeSubtitle(bytes(0x93, 0x4f, 0x6c, 0xe1, 0x94))
    expect(r.text).toBe('“Olá”')
  })

  it('never throws on invalid bytes', () => {
    expect(() => decodeSubtitle(bytes(0xff, 0xff, 0xc3, 0x28, 0xa0))).not.toThrow()
  })

  it('handles empty input', () => {
    const r = decodeSubtitle(new Uint8Array())
    expect(r.text).toBe('')
    expect(r.meta.encoding).toBe('utf-8')
  })
})

describe('decodeSubtitle: corrupted UTF-8 BOM', () => {
  it('does not report BOM + invalid Latin-1 as certain', () => {
    const r = decodeSubtitle(
      Uint8Array.from([0xef, 0xbb, 0xbf, ...Buffer.from('1\nNão há ação\n', 'latin1')])
    )
    expect(r.meta.bom).toBe(true)
    expect(r.meta.confidence).not.toBeNull()
    expect(r.meta.confidence).toBeLessThan(0.5)
    expect(r.text).toContain('\uFFFD')
  })
})

describe('decodeSubtitle: chardet sampling', () => {
  it('detects real text quickly in large .ass with uuencoded [Fonts]', () => {
    const head = '[Script Info]\nTitle: x\n\n[Events]\n'
    const dialogue = Buffer.from(
      'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Não há ação, você está aí?\n',
      'latin1'
    )
    const events = Buffer.concat(Array.from({ length: 200 }, () => dialogue))
    const font =
      '[Fonts]\nfontname: a.ttf\n' +
      'A'.repeat(79).concat('\n').repeat(600_000) +
      '\n[Graphics]\nx\n'
    const file = Buffer.concat([Buffer.from(head), events, Buffer.from(font)])
    expect(file.length).toBeGreaterThan(40 * 1024 * 1024)
    const t0 = performance.now()
    const r = decodeSubtitle(file)
    expect(performance.now() - t0).toBeLessThan(2000)
    expect(r.meta.encoding).toBe('windows-1252')
    expect(r.text).toContain('Não há ação')
    expect(DETECT_SAMPLE_BYTES).toBe(128 * 1024)
  })

  it('samples large files without binary sections as well', () => {
    const line = Buffer.from('Olá ação você\n', 'latin1')
    const file = Buffer.concat(Array.from({ length: 400_000 }, () => line))
    const r = decodeSubtitle(file)
    expect(r.meta.encoding).toBe('windows-1252')
    expect(r.text.startsWith('Olá ação')).toBe(true)
  })
})

describe('decodeSubtitle: properties', () => {
  it('round-trips UTF-8 for any valid unicode string (BOM restored)', () => {
    fc.assert(
      fc.property(fc.string({ unit: 'grapheme' }), (s) => {
        const r = decodeSubtitle(utf8(s))
        expect((r.meta.bom ? '﻿' : '') + r.text).toBe(s)
      })
    )
  })
})

describe('analyzeEol', () => {
  it.each([
    ['a\nb\n', '\n', '\n'],
    ['a\r\nb\r\n', '\r\n', '\r\n'],
    ['a\rb\r', '\r', '\r'],
    ['sem quebras', '\n', '\n'],
    ['a\r\nb\nc\r\n', 'mixed', '\r\n'],
    ['a\nb\r\n', 'mixed', '\r\n'], // tie: \r\n wins
    ['a\nb\nc\r\n', 'mixed', '\n']
  ] as const)('%j -> eol=%j dominant=%j', (text, eol, dominantEol) => {
    expect(analyzeEol(text)).toEqual({ eol, dominantEol })
  })
})
