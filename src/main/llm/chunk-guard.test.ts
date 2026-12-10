import { describe, expect, it } from 'vitest'
import {
  inspectChunk,
  languagesDiffer,
  primaryLanguage,
  translationText,
  weightedLength,
  type GuardLine
} from './chunk-guard'

const line = (cueId: number, plain: string, translated: string): GuardLine => ({
  cueId,
  plain,
  translated
})
const EN_PT = { sourceLang: 'en', targetLang: 'pt-BR' }

describe('primaryLanguage / languagesDiffer', () => {
  it('normalizes ISO 639-2 and BCP-47; treats und and invalid tags as unknown', () => {
    expect(primaryLanguage('eng')).toBe('en')
    expect(primaryLanguage('pt-BR')).toBe('pt')
    expect(primaryLanguage('chi')).toBe('zh')
    expect(primaryLanguage('und')).toBeNull()
    expect(primaryLanguage('not a tag')).toBeNull()
    expect(primaryLanguage(undefined)).toBeNull()
  })

  it('only differs when both languages are known and different', () => {
    expect(languagesDiffer({ sourceLang: 'eng', targetLang: 'pt-BR' })).toBe(true)
    expect(languagesDiffer({ sourceLang: 'pt-PT', targetLang: 'pt-BR' })).toBe(false)
    expect(languagesDiffer({ targetLang: 'pt-BR' })).toBe(false)
    expect(languagesDiffer({ sourceLang: 'und', targetLang: 'pt-BR' })).toBe(false)
  })
})

describe('translationText / weightedLength', () => {
  it('strips markers and replaces <br/> with a space', () => {
    expect(translationText('<g1>Olá</g1>,<br/>mundo<x2/>!')).toBe('Olá, mundo!')
  })

  it('weights CJK characters at 2.5 each', () => {
    expect(weightedLength('abc')).toBe(3)
    expect(weightedLength('何を')).toBe(5)
  })
})

describe('inspectChunk: block duplication', () => {
  it('flags two distinct long sources with the same translation and holds the rest of the batch', () => {
    const issues = inspectChunk(
      [
        line(1, 'Where did you put the keys yesterday?', 'Onde você colocou o carro?'),
        line(2, 'I parked the car behind the station.', 'Estacionei atrás da estação.'),
        line(3, 'We should go before it gets dark.', 'Estacionei atrás da estação!')
      ],
      [],
      { targetLang: 'pt-BR' }
    )
    expect(issues.get(2)).toEqual([{ code: 'DUPLICATE_TRANSLATION', id: 3 }])
    expect(issues.get(3)).toEqual([{ code: 'DUPLICATE_TRANSLATION', id: 2 }])
    // Line 1 may also be shifted, so it is held for re-check.
    expect(issues.get(1)).toEqual([{ code: 'MISALIGNED_ANSWER' }])
  })

  it('compares against already accepted chunk lines without flagging them', () => {
    const issues = inspectChunk(
      [line(5, 'We should go before it gets dark.', 'Estacionei atrás da estação.')],
      [line(4, 'I parked the car behind the station.', 'Estacionei atrás da estação.')],
      EN_PT
    )
    expect(issues.get(5)).toEqual([{ code: 'DUPLICATE_TRANSLATION', id: 4 }])
    expect(issues.has(4)).toBe(false)
  })

  it('ignores short sources and identical sources (ignoring punctuation and case)', () => {
    const short = inspectChunk(
      [line(1, 'Yes.', 'Sim.'), line(2, 'Yeah.', 'Sim.'), line(3, 'Okay!', 'Sim!')],
      [],
      EN_PT
    )
    expect(short.size).toBe(0)
    const same = inspectChunk(
      [
        line(1, 'I will never forgive you for this!', 'Nunca vou te perdoar por isso!'),
        line(2, 'I will never forgive you for this...', 'Nunca vou te perdoar por isso...')
      ],
      [],
      EN_PT
    )
    expect(same.size).toBe(0)
  })

  it('does not flag distinct translations', () => {
    const issues = inspectChunk(
      [
        line(1, 'Where did you put the keys yesterday?', 'Onde você pôs as chaves ontem?'),
        line(2, 'I parked the car behind the station.', 'Estacionei o carro atrás da estação.')
      ],
      [],
      EN_PT
    )
    expect(issues.size).toBe(0)
  })
})

describe('inspectChunk: echo and length ratio', () => {
  const longEn = 'I told you a hundred times not to touch my things.'

  it('flags verbatim echo on long lines with different languages', () => {
    const issues = inspectChunk([line(1, longEn, `<g1>${longEn}</g1>`)], [], EN_PT)
    expect(issues.get(1)).toEqual([{ code: 'UNTRANSLATED_ECHO' }])
  })

  it('does not flag echo when the line is short, languages match, or source is unknown', () => {
    expect(inspectChunk([line(1, 'Good morning!', 'Good morning!')], [], EN_PT).size).toBe(0)
    expect(
      inspectChunk([line(1, longEn, longEn)], [], { sourceLang: 'en-GB', targetLang: 'en' }).size
    ).toBe(0)
    expect(inspectChunk([line(1, longEn, longEn)], [], { targetLang: 'pt-BR' }).size).toBe(0)
  })

  it('flags translations 4× longer or 5× shorter than the source', () => {
    const long = inspectChunk([line(1, longEn, `${'Eu te disse. '.repeat(17)}`)], [], EN_PT)
    expect(long.get(1)).toEqual([{ code: 'LENGTH_RATIO', direction: 'long' }])
    const short = inspectChunk([line(1, longEn, 'Não.')], [], EN_PT)
    expect(short.get(1)).toEqual([{ code: 'LENGTH_RATIO', direction: 'short' }])
  })

  it('produces no false positives for real EN→PT, JA→PT, ZH→PT, KO→PT, and PT→JA pairs', () => {
    const pairs: [string, string, string][] = [
      ['en', longEn, 'Eu te disse cem vezes para não mexer nas minhas coisas.'],
      ['ja', 'お前は一体何を考えているんだ？', 'Que diabos você está pensando?'],
      ['ja', 'そうなんだ、わかったよ、ありがとう', 'Entendi, obrigado.'],
      [
        'zh',
        '我们必须在天黑之前到达那个村庄',
        'Precisamos chegar àquela aldeia antes de escurecer.'
      ],
      [
        'ko',
        '우리는 어두워지기 전에 그 마을에 도착해야 해',
        'Temos que chegar àquela vila antes de escurecer.'
      ],
      ['zh', '你到底想说什么', 'O que exatamente você está tentando me dizer com tudo isso?']
    ]
    for (const [src, plain, pt] of pairs)
      expect(
        inspectChunk([line(1, plain, pt)], [], { sourceLang: src, targetLang: 'pt-BR' }).size,
        `${src}: ${plain}`
      ).toBe(0)
    const ptJa = inspectChunk(
      [
        line(1, 'Precisamos chegar àquela aldeia antes de escurecer.', '暗くなる前に村に着かないと')
      ],
      [],
      { sourceLang: 'pt-BR', targetLang: 'ja' }
    )
    expect(ptJa.size).toBe(0)
  })

  it('avoids false positives via CJK weighting (raw ratio 0.13×)', () => {
    const pt = 'Precisamos chegar àquela aldeia antes de escurecer, entendeu?'
    const ja = '暗くなる前に村へ'
    expect(ja.length / pt.length).toBeLessThan(0.2)
    expect(
      inspectChunk([line(1, pt, ja)], [], { sourceLang: 'pt-BR', targetLang: 'ja' }).size
    ).toBe(0)
  })
})
