import { describe, expect, it, vi } from 'vitest'
import * as cleanCueModule from './clean-cue'
import { assFormat } from '../ass'
import { srtFormat } from '../srt'
import { vttFormat } from '../vtt'
import { cleanDocument } from './clean-document'
import { cuesOf, EMOJI, NO_CLEANUP, TAGS } from './test-support'

const srt = (...texts: string[]): string =>
  texts.map((t, i) => `${i + 1}\n00:00:0${i + 1},000 --> 00:00:0${i + 1},500\n${t}\n`).join('\n')

const T1 = '00:01.000 --> 00:02.000'
const T2 = '00:03.000 --> 00:04.000'
const T3 = '00:05.000 --> 00:06.000'

const cleanVtt = (src: string): string =>
  vttFormat.serialize(cleanDocument(vttFormat.parse(src), EMOJI).doc)
const timings = (src: string): number[] => cuesOf(vttFormat.parse(src)).map((c) => c.start.ms)

describe('cleanDocument', () => {
  it('returns the same document instance when all options are disabled', () => {
    const doc = srtFormat.parse(srt('<i>Oi 😀</i>', '😀'))
    const result = cleanDocument(doc, NO_CLEANUP)
    expect(result.doc).toBe(doc)
    expect(result.report).toEqual({ removedCues: 0, changedCues: 0 })
  })

  it('returns the same document instance when nothing needs cleaning', () => {
    const doc = srtFormat.parse(srt('Oi', '...'))
    expect(cleanDocument(doc, { ...TAGS, removeEmoji: true }).doc).toBe(doc)
  })

  it.each(['ass', 'ssa'])('leaves %s untouched', (dialect) => {
    const script = dialect === 'ssa' ? 'v4.00' : 'v4.00+'
    const doc = assFormat.parse(
      `[Script Info]\nScriptType: ${script}\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\i1}Oi 😀\n`
    )
    expect(doc.format).toBe(dialect)
    const result = cleanDocument(doc, { ...TAGS, removeEmoji: true })
    expect(result.doc).toBe(doc)
    expect(result.report).toEqual({ removedCues: 0, changedCues: 0 })
  })

  it('counts removed and changed cues without mutating untouched cues or input document', () => {
    const src = srt('😀', 'Oi 😀', 'Tchau')
    const doc = srtFormat.parse(src)
    const result = cleanDocument(doc, EMOJI)
    expect(result.report).toEqual({ removedCues: 1, changedCues: 1 })
    expect(cuesOf(result.doc)[1]).toBe(doc.items[2])
    expect(srtFormat.serialize(doc)).toBe(src)
  })

  it('does not renumber IDs and keeps line numbers pointing to the original file', () => {
    const doc = srtFormat.parse(srt('😀', 'Um', '😀', 'Dois 😀'))
    const kept = cuesOf(cleanDocument(doc, EMOJI).doc)
    expect(kept.map((c) => [c.id, c.line, c.endLine])).toEqual([
      [2, 5, 7],
      [4, 13, 15]
    ])
  })

  it('renumbers repaired SRT after removing cues', () => {
    const doc = srtFormat.parse(srt('😀', 'Um', '😀', 'Dois'))
    const { text } = srtFormat.serializeRepaired(cleanDocument(doc, EMOJI).doc)
    expect(text).toBe(
      '1\n00:00:02,000 --> 00:00:02,500\nUm\n\n2\n00:00:04,000 --> 00:00:04,500\nDois\n'
    )
  })

  it('SRT: removing the last cue preserves trailing content', () => {
    const doc = srtFormat.parse(srt('Um', '😀'))
    expect(srtFormat.serialize(cleanDocument(doc, EMOJI).doc)).toBe(srt('Um'))
  })

  it('SRT: unparsed blocks survive removal of a neighboring cue', () => {
    const doc = srtFormat.parse(`${srt('😀')}\nlixo\n\n2\n00:00:09,000 --> 00:00:10,000\nB\n`)
    const out = srtFormat.serialize(cleanDocument(doc, EMOJI).doc)
    expect(out).toBe('lixo\n\n2\n00:00:09,000 --> 00:00:10,000\nB\n')
  })

  it('SRT: removing a glued cue leaves the next cue separated', () => {
    const cue = (n: number, t: string): string =>
      `${n}\n00:00:0${n},000 --> 00:00:0${n},500\n${t}\n`
    const doc = srtFormat.parse(cue(1, 'A') + cue(2, '😀') + cue(3, 'C'))
    expect(srtFormat.serialize(cleanDocument(doc, EMOJI).doc)).toBe(
      `${cue(1, 'A')}\n${cue(3, 'C')}`
    )
  })

  it('VTT: keeps NOTE even when many blank lines follow the removed cue', () => {
    const src = `WEBVTT\n\nNOTE a\n\n${T1}\n😀\n\n\n\n\n\n\n${T2}\nB\n`
    expect(cleanVtt(src)).toBe(`WEBVTT\n\nNOTE a\n\n${T2}\nB\n`)
  })

  it('CRLF: uses the file EOL for inserted blank lines', () => {
    const src = `WEBVTT\r\n\r\n${T1}\r\nA\r\n${T2}\r\n😀\r\n${T3}\r\nC\r\n`
    expect(cleanVtt(src)).toBe(`WEBVTT\r\n\r\n${T1}\r\nA\r\n\r\n${T3}\r\nC\r\n`)
  })

  it('VTT: removing the first cue preserves header, NOTE, STYLE, and REGION', () => {
    const head = 'WEBVTT - t\n\nSTYLE\n::cue { color: red }\n\nREGION\nid:a\n\nNOTE antes\n\n'
    expect(cleanVtt(`${head}um\n${T1}\n😀\n\n${T2}\nB\n`)).toBe(`${head}${T2}\nB\n`)
  })

  it('VTT: separates NOTE blocks before and after a removed cue with a blank line', () => {
    const src = `WEBVTT\n\nNOTE a\n\n${T1}\n😀\n\nNOTE b\n\n${T2}\nB\n`
    expect(cleanVtt(src)).toBe(`WEBVTT\n\nNOTE a\n\nNOTE b\n\n${T2}\nB\n`)
  })

  it('VTT: preserves NOTE blocks around a removed last cue', () => {
    const src = `WEBVTT\n\n${T1}\nA\n\nNOTE a\n\n${T2}\n😀\n\nNOTE b\n`
    expect(cleanVtt(src)).toBe(`WEBVTT\n\n${T1}\nA\n\nNOTE a\n\nNOTE b\n`)
  })

  it('VTT: leaves the header when all cues are removed', () => {
    const result = cleanDocument(vttFormat.parse(`WEBVTT\n\n${T1}\n😀\n`), EMOJI)
    expect(cuesOf(result.doc)).toEqual([])
    expect(vttFormat.serialize(result.doc).startsWith('WEBVTT\n')).toBe(true)
  })

  it.each([
    ['glued to previous cue', `WEBVTT\n\n${T1}\nA\n${T2}\n😀\n\n${T3}\nC\n`],
    ['glued to next cue', `WEBVTT\n\n${T1}\nA\n\n${T2}\n😀\n${T3}\nC\n`],
    ['glued to a NOTE', `WEBVTT\n\n${T1}\nA\n\nNOTE n\n${T2}\n😀\n${T3}\nC\n`],
    ['glued to header', `WEBVTT\n${T2}\n😀\n${T1}\nA\n\n${T3}\nC\n`]
  ])('VTT: removing a cue %s does not merge neighbors', (_, src) => {
    const out = cleanVtt(src)
    expect(timings(out)).toEqual([1000, 5000])
    expect(cuesOf(vttFormat.parse(out)).map((c) => c.nodes.length)).toEqual([1, 1])
    if (src.includes('NOTE')) expect(out).toContain('NOTE n')
  })

  it('VTT: removes the cue identifier along with the cue', () => {
    expect(cleanVtt(`WEBVTT\n\nid-1\n${T1}\n😀\n\nid-2\n${T2}\nB\n`)).toBe(
      `WEBVTT\n\nid-2\n${T2}\nB\n`
    )
  })

  it('VTT: preserves cue settings on modified cues', () => {
    const src = `WEBVTT\n\n${T1} align:start line:0\nOi 😀\n`
    expect(cleanVtt(src)).toBe(`WEBVTT\n\n${T1} align:start line:0\nOi\n`)
  })

  describe('single pass per cue', () => {
    const HI = { ...NO_CLEANUP, hearingImpaired: true }
    const calls = (src: string): number => {
      const spy = vi.spyOn(cleanCueModule, 'cleanCue')
      spy.mockClear()
      cleanDocument(srtFormat.parse(src), HI)
      const n = spy.mock.calls.length
      spy.mockRestore()
      return n
    }

    it('runs cleanCue once per cue when the file is all-caps (no speaker labels)', () => {
      expect(calls(srt('HELLO THERE', 'WHO ARE YOU', '[DOOR SLAMS]'))).toBe(3)
    })

    it('only reruns cues containing ":" when speaker labels are enabled', () => {
      expect(calls(srt('Hello there', 'JOHN: Hi', 'Fine'))).toBe(3 + 1)
    })

    it('preserves speaker label stripping results', () => {
      const doc = srtFormat.parse(srt('JOHN: Hi', 'Fine'))
      const out = srtFormat.serialize(cleanDocument(doc, HI).doc)
      expect(out).toContain('Hi')
      expect(out).not.toContain('JOHN')
    })
  })
})
