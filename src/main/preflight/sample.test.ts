import { describe, expect, it } from 'vitest'
import type { Item } from '../parsers'
import { assFormat } from '../parsers/ass'
import { srtFormat } from '../parsers/srt'
import { pickSample, sampleParts } from './sample'

const srt = (n: number, text = (i: number) => `Line number ${i} of the episode.`): string =>
  Array.from({ length: n }, (_, i) => {
    const s = String(i + 1).padStart(2, '0')
    return `${i + 1}\n00:${s.slice(-2)}:01,000 --> 00:${s.slice(-2)}:02,000\n${text(i + 1)}`
  }).join('\n\n') + '\n'

const ids = (doc: ReturnType<typeof srtFormat.parse>): number[] =>
  doc.items.flatMap((i) => (i.kind === 'cue' ? [i.id] : []))

const ass = (...texts: string[]): string =>
  [
    '[Script Info]',
    'ScriptType: v4.00+',
    '',
    '[Events]',
    'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
    ...texts.map(
      (t, i) =>
        `Dialogue: 0,0:00:${String(i + 1).padStart(2, '0')}.00,0:00:${String(i + 1).padStart(2, '0')}.50,Default,,0,0,0,,${t}`
    ),
    ''
  ].join('\n')

describe('pickSample', () => {
  it('escolhe uma fala só, a primeira a partir do meio, sempre a mesma', () => {
    const doc = srtFormat.parse(srt(40))
    const a = pickSample(doc, ids(doc))
    expect(a.map((l) => l.cueId)).toEqual([21])
    expect(pickSample(doc, ids(doc))).toEqual(a)
  })

  it('traz timecode, número da linha do arquivo e o texto original', () => {
    const doc = srtFormat.parse(srt(3))
    const [first] = pickSample(doc, [2])
    expect(first).toMatchObject({ cueId: 2, line: 5, startMs: 121_000 })
    expect(first.parts).toEqual([{ kind: 'text', text: 'Line number 2 of the episode.' }])
  })

  it('só considera falas que vão à IA e pula falas curtas ou longas demais', () => {
    const doc = srtFormat.parse(
      srt(40, (i) =>
        i === 21
          ? 'Oh.'
          : i === 22
            ? `${'Very long line. '.repeat(8)}`
            : `Line number ${i} of the episode.`
      )
    )
    expect(pickSample(doc, ids(doc)).map((l) => l.cueId)).toEqual([23])
    expect(
      pickSample(
        doc,
        ids(doc).filter((id) => id <= 10)
      ).map((l) => l.cueId)
    ).toEqual([6])
  })

  it('sem candidata depois do meio, usa a última antes dele', () => {
    const doc = srtFormat.parse(
      srt(10, (i) => (i > 3 ? 'Oh.' : `Line number ${i} of the episode.`))
    )
    expect(pickSample(doc, ids(doc)).map((l) => l.cueId)).toEqual([3])
  })

  it('nunca mostra placa, letreiro ou desenho; tira as tags do texto', () => {
    const doc = assFormat.parse(
      ass(
        '{\\fnArtistamp\\fs42\\pos(512,188)}ORION LINE PLATFORM NINE',
        '{\\move(0,0,10,10)}The sign is moving across here',
        '{\\p1}m 0 0 l 100 0 100 100 0 100{\\p0}',
        '{\\an8}{\\i1}The last train leaves at midnight.{\\i0}\\NIf we miss it, we stay.'
      )
    )
    const [line] = pickSample(doc, ids(doc as never))
    expect(line.cueId).toBe(4)
    expect(line.parts).toEqual([
      { kind: 'text', text: 'The last train leaves at midnight.' },
      { kind: 'break', text: '⏎' },
      { kind: 'text', text: 'If we miss it, we stay.' }
    ])
  })

  it('sem fala com letras, devolve vazio', () => {
    const doc = srtFormat.parse(srt(4, () => '♪ ♪ ♪'))
    expect(pickSample(doc, ids(doc))).toEqual([])
    expect(pickSample(doc, [])).toEqual([])
    expect(pickSample(doc, [999])).toEqual([])
  })
})

describe('sampleParts', () => {
  const cueOf = (raw: string, format = srtFormat): Item<unknown> => {
    const doc = format.parse(raw)
    return doc.items.find((i) => i.kind === 'cue')!
  }

  it('só o texto, sem tags, com as quebras de linha (SRT)', () => {
    const cue = cueOf('1\n00:00:01,000 --> 00:00:02,000\n<i>Hello</i>\nthere\n')
    if (cue.kind !== 'cue') throw new Error('cue')
    expect(sampleParts(cue)).toEqual([
      { kind: 'text', text: 'Hello' },
      { kind: 'break', text: '⏎' },
      { kind: 'text', text: 'there' }
    ])
  })

  it('tira as tags de override do ASS', () => {
    const cue = cueOf(
      [
        '[Script Info]',
        'ScriptType: v4.00+',
        '',
        '[Events]',
        'Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text',
        'Dialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,{\\an8}Top line',
        ''
      ].join('\n'),
      assFormat as never
    )
    if (cue.kind !== 'cue') throw new Error('cue')
    expect(sampleParts(cue)).toEqual([{ kind: 'text', text: 'Top line' }])
  })

  it('limita a 120 caracteres com reticência', () => {
    const long = 'a'.repeat(200)
    const cue = cueOf(`1\n00:00:01,000 --> 00:00:02,000\n<i>${long}</i>\n`)
    if (cue.kind !== 'cue') throw new Error('cue')
    const parts = sampleParts(cue)
    const joined = parts.map((p) => p.text).join('')
    expect([...joined]).toHaveLength(120)
    expect(joined.endsWith('…')).toBe(true)
    expect(parts.every((p) => p.kind === 'text')).toBe(true)
  })

  it('torna os controles visíveis', () => {
    const cue = cueOf('1\n00:00:01,000 --> 00:00:02,000\nA\u0001B\tC\n')
    if (cue.kind !== 'cue') throw new Error('cue')
    expect(
      sampleParts(cue)
        .map((p) => p.text)
        .join('')
    ).toBe('A␁B␉C')
  })
})
