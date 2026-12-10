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
  it('deterministically picks a single line starting from the midpoint', () => {
    const doc = srtFormat.parse(srt(40))
    const a = pickSample(doc, ids(doc))
    expect(a.map((l) => l.cueId)).toEqual([21])
    expect(pickSample(doc, ids(doc))).toEqual(a)
  })

  it('returns timecode, file line number, and original text', () => {
    const doc = srtFormat.parse(srt(3))
    const [first] = pickSample(doc, [2])
    expect(first).toMatchObject({ cueId: 2, line: 5, startMs: 121_000 })
    expect(first.parts).toEqual([{ kind: 'text', text: 'Line number 2 of the episode.' }])
  })

  it('considers only lines sent to AI and skips overly short or long lines', () => {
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

  it('falls back to the last candidate before the midpoint when none follow it', () => {
    const doc = srtFormat.parse(
      srt(10, (i) => (i > 3 ? 'Oh.' : `Line number ${i} of the episode.`))
    )
    expect(pickSample(doc, ids(doc)).map((l) => l.cueId)).toEqual([3])
  })

  it('skips signs, typesets, and drawings and strips tags from dialogue', () => {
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

  it('returns empty array when no lines contain letters', () => {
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

  it('keeps only text and line breaks without tags (SRT)', () => {
    const cue = cueOf('1\n00:00:01,000 --> 00:00:02,000\n<i>Hello</i>\nthere\n')
    if (cue.kind !== 'cue') throw new Error('cue')
    expect(sampleParts(cue)).toEqual([
      { kind: 'text', text: 'Hello' },
      { kind: 'break', text: '⏎' },
      { kind: 'text', text: 'there' }
    ])
  })

  it('strips ASS override tags', () => {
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

  it('truncates to 120 characters with an ellipsis', () => {
    const long = 'a'.repeat(200)
    const cue = cueOf(`1\n00:00:01,000 --> 00:00:02,000\n<i>${long}</i>\n`)
    if (cue.kind !== 'cue') throw new Error('cue')
    const parts = sampleParts(cue)
    const joined = parts.map((p) => p.text).join('')
    expect([...joined]).toHaveLength(120)
    expect(joined.endsWith('…')).toBe(true)
    expect(parts.every((p) => p.kind === 'text')).toBe(true)
  })

  it('renders control characters visibly', () => {
    const cue = cueOf('1\n00:00:01,000 --> 00:00:02,000\nA\u0001B\tC\n')
    if (cue.kind !== 'cue') throw new Error('cue')
    expect(
      sampleParts(cue)
        .map((p) => p.text)
        .join('')
    ).toBe('A␁B␉C')
  })
})
