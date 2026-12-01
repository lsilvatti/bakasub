import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import type { SubtitleFormat } from '../core/format'
import { srtFormat } from '../srt'
import { vttFormat } from '../vtt'
import { cleanDocument } from './clean-document'
import { cuesOf } from './test-support'
import type { CleanupOptions } from './types'

/** Pedaços que, juntos, formam tags, entidades, emojis, timings e blocos especiais. */
const FRAGMENTS = [
  'a',
  'Oi',
  '7',
  ' ',
  '  ',
  '.',
  '<',
  '>',
  '/',
  'i>',
  '<i>',
  '</i>',
  '<b>',
  '</b>',
  '<font color="red">',
  '<v Ana>',
  '<c.x>',
  '<ruby>',
  '</ruby>',
  '<rt>',
  '</rt>',
  '<00:01.500>',
  '{',
  '}',
  '\\',
  '{\\i1}',
  '{\\an8}',
  '{\\an8\\b1}',
  '&',
  'amp;',
  '&nbsp;',
  '--',
  '-->',
  '00:00:09,000',
  '00:09.000',
  '00:00:09,000 --> 00:00:10,000',
  '00:09.000 --> 00:10.000',
  'NOTE',
  '1',
  '#',
  '♪',
  '♫',
  '(',
  ')',
  '[',
  ']',
  '（',
  '）',
  '【',
  '】',
  'JOHN',
  'MAN 2:',
  ':',
  ': ',
  '- ',
  'HI',
  '❤',
  '©',
  '😀',
  '🇧',
  '‍',
  '️',
  '⃣',
  '🏽'
]

const line = fc
  .array(fc.constantFrom(...FRAGMENTS), { minLength: 1, maxLength: 8 })
  .map((f) => f.join(''))
  .filter((l) => l.trim() !== '')
const body = fc.array(line, { minLength: 1, maxLength: 3 }).map((l) => l.join('\n'))
const bodies = fc.array(body, { minLength: 1, maxLength: 6 })
/** `glued[i]`: sem linha em branco depois da fala i. */
const glue = fc.array(fc.boolean(), { minLength: 6, maxLength: 6 })
const eols = fc.constantFrom('\n', '\r\n')
const options: fc.Arbitrary<CleanupOptions> = fc.record({
  hearingImpaired: fc.boolean(),
  keepLyrics: fc.boolean(),
  removeTags: fc.boolean(),
  removeEmoji: fc.boolean()
})

const clock = (i: number, sep: string): string => `00:00:${String(i).padStart(2, '0')}${sep}000`
const join = (cues: string[], glued: readonly boolean[]): string =>
  cues.map((c, i) => (i === cues.length - 1 || glued[i] ? c : `${c}\n`)).join('')
const srtSource = (texts: string[], glued: readonly boolean[]): string =>
  join(
    texts.map((t, i) => `${i + 1}\n${clock(i * 2, ',')} --> ${clock(i * 2 + 1, ',')}\n${t}\n`),
    glued
  )
const vttSource = (texts: string[], glued: readonly boolean[]): string =>
  'WEBVTT\n\nNOTE n\n\n' +
  join(
    texts.map((t, i) => `${clock(i * 2, '.')} --> ${clock(i * 2 + 1, '.')}\n${t}\n`),
    glued
  )

const FORMATS: readonly [
  string,
  SubtitleFormat<unknown>,
  (texts: string[], glued: readonly boolean[]) => string
][] = [
  ['srt', srtFormat as SubtitleFormat<unknown>, srtSource],
  ['vtt', vttFormat as SubtitleFormat<unknown>, vttSource]
]

describe.each(FORMATS)('propriedades da limpeza: %s', (_, format, source) => {
  const check = (
    serialize: SubtitleFormat<unknown>['serialize'],
    gluing: fc.Arbitrary<boolean[]>
  ): void => {
    fc.assert(
      fc.property(bodies, gluing, eols, options, (texts, glued, eol, opts) => {
        const original = format.parse(source(texts, glued).replaceAll('\n', eol))
        const once = cleanDocument(original, opts)
        const kept = cuesOf(once.doc)
        expect(kept.length + once.report.removedCues).toBe(cuesOf(original).length)

        // Limpar de novo o documento em memória não muda nada.
        const again = cleanDocument(once.doc, opts)
        expect(again.report).toEqual({ removedCues: 0, changedCues: 0 })
        expect(again.doc).toBe(once.doc)

        // A saída é lida de novo pelo parser, com os mesmos tempos.
        if (kept.length === 0) return
        const reparsed = format.parse(serialize(once.doc))
        expect(cuesOf(reparsed).map((c) => [c.start.ms, c.end.ms])).toEqual(
          kept.map((c) => [c.start.ms, c.end.ms])
        )

        // Limpar a saída relida não muda nada.
        expect(cleanDocument(reparsed, opts).report).toEqual({ removedCues: 0, changedCues: 0 })
      }),
      { numRuns: 3000 }
    )
  }

  // Falas coladas só são garantidas na saída reparada, que as separa: é a que o pipeline grava.
  it('serialização exata', () =>
    check((d) => format.serialize(d), fc.constant(Array<boolean>(6).fill(false))))
  it('serialização reparada (a gravada pelo pipeline)', () =>
    check((d) => format.serializeRepaired(d).text, glue))
})
