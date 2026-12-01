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

describe('pickSample', () => {
  it('escolhe 4 falas espalhadas, sem abertura nem créditos, sempre as mesmas', () => {
    const doc = srtFormat.parse(srt(40))
    const a = pickSample(doc, ids(doc))
    expect(a).toHaveLength(4)
    expect(a.map((l) => l.cueId)).toEqual([6, 16, 26, 36])
    expect(a.map((l) => l.cueId)).not.toContain(1)
    expect(a.map((l) => l.cueId)).not.toContain(40)
    expect(pickSample(doc, ids(doc))).toEqual(a)
  })

  it('traz timecode, número da linha do arquivo e o texto original', () => {
    const doc = srtFormat.parse(srt(8))
    const [first] = pickSample(doc, ids(doc))
    expect(first).toMatchObject({ cueId: 2, line: 5, startMs: 121_000 })
    expect(first.parts).toEqual([{ kind: 'text', text: 'Line number 2 of the episode.' }])
  })

  it('só amostra falas que vão à IA e pula falas curtas dentro da faixa', () => {
    const doc = srtFormat.parse(
      srt(40, (i) => (i % 10 === 3 ? 'Oh.' : `Line number ${i} of the episode.`))
    )
    const sent = ids(doc).filter((id) => id > 20)
    const sample = pickSample(doc, sent)
    expect(sample.map((l) => l.cueId)).toEqual([24, 28, 34, 38])
    expect(sample.every((l) => l.cueId > 20)).toBe(true)
  })

  it('com 4 falas ou menos mostra as que houver; sem nenhuma, devolve vazio', () => {
    const doc = srtFormat.parse(srt(10))
    expect(pickSample(doc, [3, 7]).map((l) => l.cueId)).toEqual([3, 7])
    expect(pickSample(doc, [1, 2, 3, 4])).toHaveLength(4)
    expect(pickSample(doc, [])).toEqual([])
    expect(pickSample(doc, [999])).toEqual([])
  })
})

describe('sampleParts', () => {
  const cueOf = (raw: string, format = srtFormat): Item<unknown> => {
    const doc = format.parse(raw)
    return doc.items.find((i) => i.kind === 'cue')!
  }

  it('separa texto, tag de formatação e quebra de linha (SRT)', () => {
    const cue = cueOf('1\n00:00:01,000 --> 00:00:02,000\n<i>Hello</i>\nthere\n')
    if (cue.kind !== 'cue') throw new Error('cue')
    expect(sampleParts(cue)).toEqual([
      { kind: 'tag', text: '<i>' },
      { kind: 'text', text: 'Hello' },
      { kind: 'tag', text: '</i>' },
      { kind: 'break', text: '⏎' },
      { kind: 'text', text: 'there' }
    ])
  })

  it('marca as tags de override do ASS', () => {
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
    const parts = sampleParts(cue)
    expect(parts[0]).toEqual({ kind: 'tag', text: '{\\an8}' })
    expect(parts[1]).toEqual({ kind: 'text', text: 'Top line' })
  })

  it('limita a 120 caracteres com reticência e nunca corta uma tag', () => {
    const long = 'a'.repeat(200)
    const cue = cueOf(`1\n00:00:01,000 --> 00:00:02,000\n<i>${long}</i>\n`)
    if (cue.kind !== 'cue') throw new Error('cue')
    const parts = sampleParts(cue)
    const joined = parts.map((p) => p.text).join('')
    expect([...joined]).toHaveLength(120)
    expect(joined.endsWith('…')).toBe(true)
    expect(parts.at(-1)).toEqual({ kind: 'text', text: '…' })
    expect(parts.filter((p) => p.kind === 'tag')).toEqual([{ kind: 'tag', text: '<i>' }])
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
