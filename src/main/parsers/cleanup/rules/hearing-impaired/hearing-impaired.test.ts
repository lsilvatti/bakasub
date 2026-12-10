import { describe, expect, it } from 'vitest'
import { computeContextHashes } from '../../../../memory/context-hash'
import { srtFormat } from '../../../srt'
import { vttFormat } from '../../../vtt'
import { cleanDocument } from '../../clean-document'
import {
  cleaned,
  cuesOf,
  HI,
  HI_KEEP_LYRICS,
  NO_CLEANUP,
  oneCue,
  type TextFormat
} from '../../test-support'

const FORMATS: readonly TextFormat[] = ['srt', 'vtt']

function docOf(format: TextFormat, texts: readonly string[]): ReturnType<typeof oneCue> {
  const sep = format === 'srt' ? ',' : '.'
  const cues = texts
    .map((t, i) => `${i + 1}\n00:00:0${i + 1}${sep}000 --> 00:00:0${i + 1}${sep}500\n${t}\n`)
    .join('\n')
  return format === 'srt' ? srtFormat.parse(cues) : vttFormat.parse(`WEBVTT\n\n${cues}`)
}

describe.each(FORMATS)('hearing-impaired cues: %s', (format) => {
  describe.each([
    ['without keeping lyrics', HI],
    ['keeping lyrics', HI_KEEP_LYRICS]
  ])('delimiters, %s', (_, options) => {
    it.each([
      ['[suspira] Oi', 'Oi'],
      ['(rindo) Oi', 'Oi'],
      ['{rindo} Oi', 'Oi'],
      ['（笑） Oi', 'Oi'],
      ['［笑］ Oi', 'Oi'],
      ['【笑】 Oi', 'Oi'],
      ['Oi [porta bate] você', 'Oi você'],
      ['(homem\ngritando) Oi', 'Oi'],
      ['Oi (um\ndois) tchau\nfim', 'Oi\ntchau\nfim'],
      ['<i>(sussurra) Oi</i>', '<i>Oi</i>'],
      ['[<i>porta</i>] Oi', 'Oi'],
      ['(um <i>dois) Oi</i>', '<i>Oi</i>'],
      ['(ri (baixo)) Oi', 'Oi'],
      ['[♪ música animada ♪] Oi', 'Oi'],
      ['(um [dois] Oi', '(um Oi']
    ])('%j → %j', (input, expected) => {
      expect(cleaned(format, input, options)).toBe(expected)
    })

    it.each(['Oi (sem fim', 'Oi) sem começo', '[um) Oi', '{a\\b} Oi', 'Oi {\nsem fim'])(
      'leaves %j unchanged',
      (input) => {
        expect(cleaned(format, input, options)).toBe(input)
      }
    )
  })

  describe('`]:` and `):` at the start of a line', () => {
    it.each([
      ['[Man]: Oi', 'Oi'],
      ['[Man] : Oi', 'Oi'],
      ['- [Man]: Oi', '- Oi'],
      ['<i>[Man]:</i> Oi', 'Oi'],
      ['[Man]:\nOi', 'Oi'],
      ['[homem\ngritando]: Oi', 'Oi'],
      ['(ri) [Man]: Oi', 'Oi'],
      ['[Man]: [João]: Oi', 'Oi'],
      ['Oi.\n[Man]: Tchau.', 'Oi.\nTchau.'],
      ['- [Man]:\n- Oi.', 'Oi.'],
      ['(Man): Oi', 'Oi'],
      ['- (MAN) : Oi', '- Oi']
    ])('%j → %j', (input, expected) => {
      expect(cleaned(format, input, HI)).toBe(expected)
    })

    it.each([
      ['Ele leu [a placa]: saia', 'Ele leu : saia'],
      ['Ele leu (a placa): saia', 'Ele leu : saia'],
      ['【Man】: Oi', ': Oi'],
      ['[ri] Ele disse: não', 'Ele disse: não'],
      ['[ri] :) oi', ':) oi']
    ])('keeps colon outside that pattern: %j → %j', (input, expected) => {
      expect(cleaned(format, input, HI)).toBe(expected)
    })

    it('also applies to lyric lines', () => {
      expect(cleaned(format, '[Man]: ♪ lá ♪', HI_KEEP_LYRICS)).toBe('♪ lá ♪')
    })
  })

  describe('speaker labels', () => {
    it.each([
      ['JOHN: Oi', 'Oi'],
      ['- MAN 2: Oi', '- Oi'],
      ['-MAN: Oi', '-Oi'],
      ['MR. SMITH: Oi', 'Oi'],
      ["O'BRIEN: Oi", 'Oi'],
      ['JEAN-PAUL: Oi', 'Oi'],
      ['JOÃO: Oi', 'Oi'],
      ['MAN #2: Oi', 'Oi'],
      ['JOHN : Oi', 'Oi'],
      ['<i>JOHN:</i> Oi', 'Oi'],
      ['<i>JOHN: Oi</i>', '<i>Oi</i>'],
      ['JOHN:\nOi', 'Oi'],
      ['Oi.\nJOHN: Tchau.', 'Oi.\nTchau.'],
      ['- JOHN: Oi\n- MARY: Tchau', '- Oi\n- Tchau'],
      ['(rindo) JOHN: Oi', 'Oi'],
      ['JOHN (rindo): Oi', 'Oi']
    ])('%j → %j', (input, expected) => {
      expect(cleaned(format, input, HI)).toBe(expected)
    })

    it.each([
      'Note: oi',
      'John: oi',
      'McCOY: oi',
      'A: oi',
      'A2: oi',
      '12: oi',
      'DOOR SLAMS',
      'oi JOHN: tchau',
      'RE:Zero é bom',
      'às 10:30 então',
      'I TOLD HIM: NO'
    ])('leaves %j unchanged', (input) => {
      expect(cleaned(format, input, HI)).toBe(input)
    })
  })

  describe('speaker labels: false positives', () => {
    it.each([
      'I TOLD HIM: NO',
      'MAN: STOP!',
      'I TOLD HIM:\nNO',
      'JOHN: I\nthink so.',
      'PS: traga as chaves.',
      'P.S.: eu te amo.',
      'P. S.: eu te amo.',
      'OBS: não conte.',
      'NOTE: fechado.',
      'NOTA: fechado.',
      'WARNING: alta tensão',
      'AVISO: alta tensão',
      'ATENÇÃO: alta tensão',
      '- PS: oi'
    ])('leaves %j unchanged', (input) => {
      const doc = docOf(format, [input, 'uma fala comum', 'outra fala comum'])
      expect(cleanDocument(doc, HI).doc).toBe(doc)
    })

    it.each([
      ['JOHN: OK\nMARY: oi', 'JOHN: OK\noi'],
      ['JOHN: OK\n- (ri)\nclaro.', 'JOHN: OK\nclaro.'],
      ['JOHN: 42\noi', '42\noi'],
      ['JOHN:\nOi', 'Oi'],
      ['JOHN: Oi\n- MARY: SAIA', 'Oi\n- MARY: SAIA'],
      ['- JOHN: SAIA\n- MARY: por quê?', '- JOHN: SAIA\n- por quê?'],
      ['WARNING VOICE: alta tensão', 'alta tensão']
    ])('%j → %j', (input, expected) => {
      expect(cleaned(format, input, HI)).toBe(expected)
    })
  })

  describe('emoticons are not parentheses', () => {
    it.each(['Oh :( perdi\nde novo :)', 'Oi :-( e tchau ;)', ':( perdi :)', 'Ah ;( não :-)'])(
      'leaves %j unchanged',
      (input) => {
        expect(cleaned(format, input, HI)).toBe(input)
      }
    )

    it.each([
      ['Oh :( perdi (suspira) tudo', 'Oh :( perdi tudo'],
      ['(rindo :) muito) Oi', 'Oi'],
      ['JOHN:(suspira) Oi', 'Oi'],
      ['(escute:) Oi', 'Oi']
    ])('%j → %j', (input, expected) => {
      expect(cleaned(format, input, HI)).toBe(expected)
    })
  })

  describe('two-speaker dialogue', () => {
    it.each([
      ['- [suspira]\n- Oi.', 'Oi.'],
      ['- Oi.\n- (ri)', 'Oi.'],
      ['- (ri)!\n- Oi.', 'Oi.'],
      ['<i>- (ri)\n- Oi.</i>', '<i>Oi.</i>'],
      ['(música)\n- Oi.', 'Oi.'],
      ['Oi.\n- (ri)', 'Oi.'],
      ['– (ri)\n– Oi.', 'Oi.'],
      ['- JOHN:\n- Oi.', 'Oi.'],
      ['- Vamos,\nlogo.\n- (ri)', 'Vamos,\nlogo.'],
      ['- (ri)\nOi.\n- Tchau.', 'Oi.\n- Tchau.'],
      ['- (ri)\n- Oi.\n- Tchau.', '- Oi.\n- Tchau.'],
      ['- (ri) Oi.\n- Tchau.', '- Oi.\n- Tchau.'],
      ['- Oi (ri)', '- Oi'],
      ['(ri)\n-5 graus.', '-5 graus.'],
      ['- (ri)\n-- e aí', '-- e aí']
    ])('%j → %j', (input, expected) => {
      expect(cleaned(format, input, HI)).toBe(expected)
    })
  })

  describe('kept lyrics', () => {
    it.each(['♪ lá lá ♪', '♫ lá', '♪', 'JOHN: ♪ lá ♪', '♪ NANA: lá', 'NANA: lá ♫'])(
      'leaves %j unchanged',
      (input) => {
        expect(cleaned(format, input, HI_KEEP_LYRICS)).toBe(input)
      }
    )

    it.each([
      ['♪ (ri) lá ♪', '♪ lá ♪'],
      ['♪ (lá) ♪', '♪ ♪'],
      ['(ri) ♪', '♪'],
      ['- ♪ (lá) ♪\n- Oi.', '- ♪ ♪\n- Oi.'],
      ['JOHN: Oi\n♪ MARY: lá ♪', 'Oi\n♪ MARY: lá ♪']
    ])('%j → %j', (input, expected) => {
      expect(cleaned(format, input, HI_KEEP_LYRICS)).toBe(expected)
    })
  })

  describe('removed lyrics', () => {
    it.each([
      ['♪ lá ♪ Oi', 'Oi'],
      ['Oi ♫ lá ♫ tchau', 'Oi tchau'],
      ['♪ lá ♫\nOi', 'Oi'],
      ['<i>♪ lá ♪</i>\nOi', 'Oi'],
      ['♪ lá\nOi', 'Oi'],
      ['Oi\nlá ♪', 'Oi'],
      ['♪ lá\n♪ lá\nOi', 'Oi'],
      ['♪ lá\nOi\n♪ lá', 'Oi'],
      ['♪ um ♪ Oi ♪ dois ♪', 'Oi'],
      ['- ♪ lá ♪\n- Oi.', 'Oi.']
    ])('%j → %j', (input, expected) => {
      expect(cleaned(format, input, HI)).toBe(expected)
    })

    it.each([
      '♪ lá lá ♪',
      '♫ lá',
      'lá ♪',
      '♪',
      '♪♪',
      '♪ ♪',
      '♪♪ lá ♪♪',
      '♪ lá\nlá ♫',
      '♪ um\ndois\ntrês ♪',
      '<i>♪ um\ndois ♪</i>',
      '(ri) ♪'
    ])('drops %j', (input) => {
      expect(cleaned(format, input, HI)).toBeNull()
    })
  })

  describe('cue removal', () => {
    it.each(['[porta]', '(ri)...', '- (ri)', 'JOHN:', '[porta]\n(tiro)'])('drops %j', (input) => {
      const doc = docOf(format, ['oi', input])
      const { doc: out, report } = cleanDocument(doc, HI_KEEP_LYRICS)
      expect(cuesOf(out).map((c) => c.id)).toEqual([1])
      expect(report).toEqual({ removedCues: 1, changedCues: 0 })
    })

    it('keeps a cue that still contains a digit', () => {
      expect(cleaned(format, '(ri) 7', HI)).toBe('7')
    })

    it.each(['...', '?!', '- ...'])('keeps %j unchanged when nothing was stripped', (input) => {
      expect(cleaned(format, input, HI)).toBe(input)
    })

    it('keepLyrics without hearingImpaired is a no-op', () => {
      const doc = docOf(format, ['[porta] JOHN: oi', '♪ lá ♪'])
      expect(cleanDocument(doc, { ...NO_CLEANUP, keepLyrics: true }).doc).toBe(doc)
    })

    it('keepLyrics without hearingImpaired does not retain a cue emptied by emoji removal', () => {
      const options = { ...NO_CLEANUP, keepLyrics: true, removeEmoji: true }
      expect(cleaned(format, '♪ 😀', options)).toBeNull()
    })
  })

  describe('label becomes speaker', () => {
    const speakers = (...texts: string[]): (string | undefined)[] =>
      cuesOf(cleanDocument(docOf(format, texts), HI).doc).map((c) => c.actor)

    it('single speaker label', () => {
      expect(speakers('JOHN: oi', '- MAN 2: oi', 'MARY:\noi')).toEqual(['JOHN', 'MAN 2', 'MARY'])
    })

    it('does not set speaker when two labels are present', () => {
      expect(speakers('- JOHN: oi\n- MARY: tchau', 'JOHN: oi\nMARY: tchau')).toEqual([
        undefined,
        undefined
      ])
    })

    it.each([
      '- JOHN: em casa.\n- agora?',
      '- agora?\n- JOHN: em casa.',
      'agora?\n- JOHN: em casa.',
      'agora?\nJOHN: em casa.'
    ])('does not apply a single label to a two-speaker cue: %j', (input) => {
      expect(speakers(input)).toEqual([undefined])
    })

    it('sets speaker for a single person across multiple lines or the only remaining line', () => {
      expect(
        speakers('JOHN: eu acho\nque sim', '(ri)\nJOHN: oi', '- MAN 2: aonde vai?\n- (ri)')
      ).toEqual(['JOHN', 'JOHN', 'MAN 2'])
    })

    it('ignores the label of a removed line', () => {
      expect(speakers('- JOHN: (ri)\n- MARY: oi', '- JOHN: (ri)\n- oi')).toEqual([
        'MARY',
        undefined
      ])
    })

    it('propagates speaker to the AI translation unit', () => {
      const { doc } = cleanDocument(docOf(format, ['JOHN: tudo bem com você']), HI)
      expect(computeContextHashes(doc)[0].speaker).toBe('JOHN')
    })
  })

  describe('all-caps file', () => {
    const texts = (...input: string[]): string[] =>
      cuesOf(cleanDocument(docOf(format, input), HI).doc).map((c) =>
        c.nodes.map((n) => (n.type === 'text' ? n.value : n.type === 'br' ? '\n' : '')).join('')
      )

    it('keeps labels when most cues are all-caps', () => {
      expect(texts('I TOLD HIM: NO', 'JOHN: GET OUT', 'oi')).toEqual([
        'I TOLD HIM: NO',
        'JOHN: GET OUT',
        'oi'
      ])
    })

    it('still applies the rest of the rule', () => {
      expect(texts('(RI) JOHN: SAIA', 'AGORA')).toEqual(['JOHN: SAIA', 'AGORA'])
    })

    it('does not treat an exact half as a majority', () => {
      expect(texts('JOHN: oi', 'SAIA')).toEqual(['oi', 'SAIA'])
    })

    it('excludes removed descriptions and letterless cues from the count', () => {
      expect(texts('[PORTA]', '(TIRO)', '123', 'JOHN: oi')).toEqual(['123', 'oi'])
    })
  })
})

describe('hearing-impaired cues: edge cases', () => {
  it('SRT: a tag-only line does not count as a dialogue speaker', () => {
    expect(cleaned('srt', '{\\an8}\n- (ri)\n- Oi.', HI)).toBe('{\\an8}\nOi.')
  })

  it('SRT: preserves positioning override', () => {
    expect(cleaned('srt', '{\\an8}(ri) Oi', HI)).toBe('{\\an8}Oi')
    expect(cleaned('srt', '(um {\\an8} dois) Oi', HI)).toBe('{\\an8}Oi')
  })

  it('VTT: <v> speaker takes precedence over speaker label', () => {
    const { doc } = cleanDocument(oneCue('vtt', '<v Ana>JOHN: oi'), HI)
    expect(cuesOf(doc)[0].actor).toBe('Ana')
  })

  it('VTT: generic <v> speaker yields to speaker label', () => {
    const { doc } = cleanDocument(oneCue('vtt', '<v Unknown>JOHN: oi'), HI)
    expect(cuesOf(doc)[0].actor).toBe('JOHN')
  })

  it('VTT: removes entity-encoded delimiters', () => {
    expect(cleaned('vtt', '&#91;ri&#93; Oi', HI)).toBe('Oi')
  })
})
