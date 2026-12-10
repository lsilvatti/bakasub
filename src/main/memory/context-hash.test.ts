import { createHash } from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { assFormat } from '../parsers/ass'
import { srtFormat } from '../parsers/srt'
import { computeContextHashes, countWords } from './context-hash'

const sha = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex')
const ev = (start: string, text: string, style = 'Default'): string =>
  `Dialogue: 0,${start},0:00:59.00,${style},,0,0,0,,${text}`
const ass = (...lines: string[]): ReturnType<typeof assFormat.parse> =>
  assFormat.parse(`[Events]\n${lines.join('\n')}\n`)
const srt = (...texts: string[]): ReturnType<typeof srtFormat.parse> =>
  srtFormat.parse(
    texts.map((t, i) => `${i + 1}\n00:00:0${i},000 --> 00:00:0${i},500\n${t}\n`).join('\n')
  )

describe('countWords', () => {
  it('counts words, not punctuation', () => {
    expect(countWords('Olá, mundo!')).toBe(2)
    expect(countWords('... ?!')).toBe(0)
  })
  it('segments CJK text without spaces', () => {
    expect(countWords('私は学生です', 'ja')).toBeGreaterThan(1)
  })
  it('falls back to default locale on invalid sourceLang', () => {
    expect(countWords('a b c', 'not a lang!!')).toBe(3)
  })
})

describe('computeContextHashes', () => {
  it('long sentence: hashes only the payload (v2\\0\\0payload)', () => {
    const [h] = computeContextHashes(srt('Esta frase tem muitas palavras.'))
    expect(h).toMatchObject({ cueId: 1, contextUsed: false })
    expect(h.hash).toBe(sha('v2\0\0Esta frase tem muitas palavras.'))
  })

  it('sentence with up to 3 words includes previous plain text', () => {
    const hs = computeContextHashes(srt('Você vem <i>comigo</i> amanhã?', 'Sim, claro.'))
    expect(hs[1].contextUsed).toBe(true)
    expect(hs[1].hash).toBe(sha('v2\0Você vem comigo amanhã?\0Sim, claro.'))
  })

  it('first short cue uses empty previous text', () => {
    const [h] = computeContextHashes(srt('Sim.'))
    expect(h).toMatchObject({ contextUsed: true, hash: sha('v2\0\0Sim.') })
  })

  it('hashes normalized payload: different structure changes hash, raw tags do not', () => {
    const [a] = computeContextHashes(ass(ev('0:00:01.00', 'Olá {\\i1}mundo{\\i0} de novo, amigo')))
    const [b] = computeContextHashes(ass(ev('0:00:01.00', 'Olá mundo de novo, amigo')))
    const [c] = computeContextHashes(
      ass(ev('0:00:01.00', '{\\an8}Olá {\\i1}mundo{\\i0} de novo, amigo'))
    )
    expect(a.hash).not.toBe(b.hash)
    expect(c.hash).toBe(a.hash)
    expect(a.unit.payload).toBe('Olá <g1>mundo</g1> de novo, amigo')
  })

  it('previous cue is the prior translatable cue by start.ms, skipping drawing/karaoke', () => {
    const doc = ass(
      ev('0:00:05.00', 'Sim.'),
      ev('0:00:01.00', 'Primeira fala do episódio.'),
      ev('0:00:02.00', '{\\p1}m 0 0 l 1 1{\\p0}'),
      ev('0:00:03.00', '{\\k20}Ka{\\k20}ra')
    )
    const hs = computeContextHashes(doc)
    expect(hs.map((h) => h.cueId)).toEqual([1, 2]) // document order, translatable cues only
    expect(hs.map((h) => h.timeIndex)).toEqual([1, 0])
    expect(hs[0].hash).toBe(sha('v2\0Primeira fala do episódio.\0Sim.'))
  })

  it('breaks start.ms ties by file order', () => {
    const doc = ass(ev('0:00:01.00', 'Linha A do arquivo.'), ev('0:00:01.00', 'Ok.'))
    expect(computeContextHashes(doc)[1].hash).toBe(sha('v2\0Linha A do arquivo.\0Ok.'))
  })

  it('normalizes \\h, NFC, and whitespace before hashing', () => {
    const [a] = computeContextHashes(ass(ev('0:00:01.00', 'Uma  frase\\hcom café e espaços')))
    const [b] = computeContextHashes(ass(ev('0:00:01.00', 'Uma frase com café e espaços')))
    expect(a.hash).toBe(b.hash)
  })

  it('is deterministic', () => {
    const d = srt('Ok.', 'Vamos lá agora mesmo.', 'Tá.')
    expect(computeContextHashes(d)).toEqual(computeContextHashes(d))
  })

  it('extracts ASS speaker Name while ignoring generic values', () => {
    const hs = computeContextHashes(
      ass(
        named('Kamina', 'Who the hell do you think I am?'),
        named('Default', 'Line two here.'),
        named('', 'Line three here.')
      )
    )
    expect(hs.map((h) => h.speaker)).toEqual(['Kamina', undefined, undefined])
  })
})

const named = (name: string, text: string, start = '0:00:01.00'): string =>
  `Dialogue: 0,${start},0:00:59.00,Default,${name},0,0,0,,${text}`

describe('computeContextHashes: speaker in hash', () => {
  const line = "I'm so tired of this, seriously."

  it('same long sentence with different actors produces different hashes', () => {
    const [a, b] = computeContextHashes(ass(named('Simon', line), named('Yoko', line)))
    expect(a.hash).not.toBe(b.hash)
    expect(a.hash).toBe(sha(`v2\x01Simon\0\0${line}`))
  })

  it('same actor produces the same hash', () => {
    const [a, b] = computeContextHashes(
      ass(named('Simon', line), named('  Simon ', line, '0:00:09.00'))
    )
    expect(a.hash).toBe(b.hash)
  })

  it('no actor, empty, generic, or punctuation-only Name uses speakerless hash format', () => {
    const expected = sha(`v2\0\0${line}`)
    for (const name of ['', 'Default', 'NTP', 'Main', '-', 'Comment', ' default '])
      expect(computeContextHashes(ass(named(name, line)))[0].hash, name).toBe(expected)
    expect(computeContextHashes(srt(line))[0].hash).toBe(expected)
  })

  it('short sentence includes both speaker and previous line', () => {
    const hs = computeContextHashes(
      ass(named('Simon', 'Are you coming?'), named('Yoko', 'Thanks.', '0:00:02.00'))
    )
    expect(hs[1].hash).toBe(sha('v2\x01Yoko\0Are you coming?\0Thanks.'))
  })

  it('normalizes actor with NFC and whitespace while preserving case', () => {
    const nfd = 'Jose\u0301'
    const [a] = computeContextHashes(ass(named(nfd, line)))
    const [b] = computeContextHashes(ass(named('José', line)))
    const [c] = computeContextHashes(ass(named('JOSÉ', line)))
    expect(a.hash).toBe(b.hash)
    expect(c.hash).not.toBe(b.hash)
  })

  it('regression: frame-by-frame "Episode 1" sign (120 events, same actor) stays grouped', () => {
    const frames = Array.from({ length: 120 }, (_, i) => {
      const cs = String(i % 100).padStart(2, '0')
      return named(
        'Sign',
        `{\\pos(${640 + i},${360 - i})\\fscx${100 + i}}Episode 1`,
        `0:00:${String(10 + Math.floor(i / 100)).padStart(2, '0')}.${cs}`
      )
    })
    const distinct = (name: string): string[] => {
      const hs = computeContextHashes(ass(...frames.map((f) => f.replace(',Sign,', `,${name},`))))
      expect(hs).toHaveLength(120)
      // "Episode 1" has 2 words: frame 1 has prev '' and all subsequent frames have prev "Episode 1".
      expect(new Set(hs.slice(1).map((h) => h.hash)).size).toBe(1)
      return [...new Set(hs.map((h) => h.hash))]
    }
    const baseline = distinct('')
    expect(baseline).toHaveLength(2)
    expect(distinct('Sign')).toEqual(baseline) // generic actor: same as no actor
    expect(distinct('Typesetter')).toHaveLength(2) // real actor: same grouping shape
  })
})
