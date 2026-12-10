import { describe, expect, it } from 'vitest'
import { srtFormat } from '../parsers/srt'
import { toTranslationUnit, type Cue } from '../parsers'
import {
  buildRepairMessage,
  buildSystemPrompt,
  buildTranslateMessage,
  languageName,
  parseGlossary,
  responseSchema,
  speakerAttrValue
} from './prompt-builder'
import { parseTranslations } from './response-parser'
import { assFormat } from '../parsers/ass'
import { computeContextHashes } from '../memory/context-hash'
import { buildContext } from './chunker'
import { languageNotes } from './language-notes'

describe('parseGlossary', () => {
  it('accepts {source, target?, rule?} and discards invalid entries', () => {
    const r = parseGlossary([
      { source: 'senpai', rule: 'keep as is' },
      { source: 'Konoha', target: 'Folha' },
      { source: '' },
      { target: 'x' },
      'lixo',
      { source: 'só source' }
    ])
    expect(r.entries).toEqual([
      { source: 'senpai', rule: 'keep as is' },
      { source: 'Konoha', target: 'Folha' }
    ])
    expect(r.invalid).toBe(4)
  })
})

describe('languageName', () => {
  it('returns full English language name with variant', () => {
    expect(languageName('pt-BR')).toBe('Brazilian Portuguese')
    expect(languageName('ja')).toBe('Japanese')
  })
})

describe('buildSystemPrompt', () => {
  const p = buildSystemPrompt({
    targetLang: 'pt-BR',
    sourceLang: 'en',
    glossary: [
      { source: 'senpai', rule: 'keep Japanese honorifics' },
      { source: 'Konoha', target: 'Folha' }
    ]
  })
  it('places glossary at the top before rules', () => {
    expect(p.indexOf('<glossary>')).toBeLessThan(p.indexOf('Rules'))
    expect(p).toContain('1. "senpai": keep Japanese honorifics')
    expect(p).toContain('2. "Konoha" → "Folha"')
  })
  it('includes full language names and marker rules', () => {
    expect(p).toContain('from English to Brazilian Portuguese')
    expect(p).toMatch(/<gN>…<\/gN>/)
    expect(p).toContain('<xN/>')
    expect(p).toContain('<br/>')
  })
  it('places preset style between glossary and fixed rules (which take precedence)', () => {
    const sp = buildSystemPrompt({
      targetLang: 'pt-BR',
      glossary: [{ source: 'senpai', rule: 'keep' }],
      stylePrompt: '  Media type: anime.  '
    })
    const g = sp.indexOf('<glossary>')
    const st = sp.indexOf('<style>\nMedia type: anime.\n</style>')
    const rules = sp.indexOf('Rules (they always apply')
    expect(g).toBeGreaterThanOrEqual(0)
    expect(st).toBeGreaterThan(g)
    expect(rules).toBeGreaterThan(st)
    expect(
      buildSystemPrompt({ targetLang: 'pt-BR', glossary: [], stylePrompt: ' ' })
    ).not.toContain('<style>')
  })
  it('parameterizes idiomatic writing rules by target language', () => {
    expect(p).toContain('6. Write idiomatic Brazilian Portuguese')
    expect(p).toContain('imperative mood of Brazilian Portuguese')
    expect(p).toContain('Brazilian Portuguese notes:')
    expect(p).toContain('1990 Orthographic Agreement')
    const es = buildSystemPrompt({ targetLang: 'es-419', glossary: [] })
    expect(es).toContain('6. Write idiomatic Latin American Spanish')
    expect(es).toContain('¡Apunten!')
    expect(es).not.toContain('Orthographic Agreement')
    const ja = buildSystemPrompt({ targetLang: 'ja', glossary: [] })
    expect(ja).toContain('Never translate them literally.')
    expect(ja).toContain('current official spelling of Japanese.\n\nOutput:')
    expect(ja).not.toContain(' notes:')
  })
  it('includes gender rule only for languages with grammatical gender', () => {
    const rule = /7\. .* marks gender where the source often does not/
    for (const targetLang of ['pt-BR', 'pt-PT', 'es', 'es-419', 'fr', 'de', 'it', 'ru', 'pl']) {
      const sp = buildSystemPrompt({ targetLang, glossary: [] })
      expect(sp, targetLang).toMatch(rule)
      expect(sp, targetLang).toContain('consistent for the same character')
      expect(sp, targetLang).toContain('gender-neutral phrasing instead of guessing')
    }
    for (const targetLang of ['en', 'en-US', 'ja', 'zh', 'zh-Hans', 'ko', 'tr']) {
      expect(buildSystemPrompt({ targetLang, glossary: [] }), targetLang).not.toMatch(rule)
    }
    expect(p).toContain('7. Brazilian Portuguese marks gender')
    expect(p).toContain('"Que cansaço!"')
    expect(buildSystemPrompt({ targetLang: 'es', glossary: [] })).toContain('"Estoy lista"')
  })
  it('fits gender rule within ~150 tokens (rule + pt-BR example)', () => {
    const without = buildSystemPrompt({ targetLang: 'en', glossary: [] })
    const withRule = buildSystemPrompt({ targetLang: 'it', glossary: [] })
    const ruleChars = withRule.length - without.length - ('Italian'.length - 'English'.length)
    const noteChars = languageNotes('pt-BR').find((n) => n.startsWith('Gender:'))?.length ?? 0
    // ~4 chars per token in English (preflight uses the real tokenizer).
    expect(Math.ceil((ruleChars + noteChars) / 4)).toBeLessThanOrEqual(150)
  })
  it('omits <glossary> block when glossary is empty', () => {
    expect(buildSystemPrompt({ targetLang: 'pt-BR', glossary: [] })).not.toContain('<glossary>')
  })
  it('remains stable for provider prompt caching', () => {
    expect(p).toMatchSnapshot()
  })
})

describe('messages', () => {
  it('translate: includes context (with translations) and target payload', () => {
    const m = buildTranslateMessage({
      context: {
        before: [{ cueId: 1, source: 'Hi', translation: 'Oi' }],
        after: [{ cueId: 4, source: 'Bye' }]
      },
      targets: [
        { cueId: 2, payload: 'Hello <g1>world</g1>' },
        { cueId: 3, payload: 'Line<br/>two' }
      ]
    })
    expect(m).toMatchSnapshot()
    expect(m).toContain('<line id="2">Hello <g1>world</g1></line>')
    expect(m).toContain('<line id="1"><source>Hi</source><translation>Oi</translation></line>')
  })
  it('places media in the System Prompt (stable cache prefix), never in chunk messages', () => {
    const base = { targetLang: 'pt-BR', glossary: [] }
    const sys = buildSystemPrompt({ ...base, media: '  Anime X, S01E02  ' })
    expect(sys).toContain('<media>\nAnime X, S01E02\n</media>')
    expect(sys.startsWith(buildSystemPrompt(base))).toBe(true)
    expect(buildSystemPrompt({ ...base, media: '   ' })).toBe(buildSystemPrompt(base))
  })
  it('omits context and media blocks when context is empty', () => {
    const m = buildTranslateMessage({
      context: { before: [], after: [] },
      targets: [{ cueId: 1, payload: 'a' }]
    })
    expect(m).not.toContain('<media>')
    expect(m).not.toContain('<context>')
  })
  it('repair: describes each issue with the concrete marker', () => {
    const cue = srtFormat.parse('1\n00:00:01,000 --> 00:00:02,000\nA <i>b</i> c {\\an8} d\n')
      .items[0] as Cue<unknown>
    const unit = toTranslationUnit(cue)!
    const m = buildRepairMessage({
      context: { before: [], after: [] },
      failures: [
        {
          unit,
          returned: 'A b c d',
          issues: [
            { code: 'MISSING_MARKER', id: 1 },
            { code: 'MISSING_MARKER', id: 2 }
          ]
        }
      ]
    })
    expect(m).toContain('<g1>…</g1> is missing')
    expect(m).toContain('<x2/> is missing')
    expect(m).toContain('<returned>A b c d</returned>')
    expect(m).toMatchSnapshot()
  })
})

describe('speaker', () => {
  it('explains the speaker attribute in fixed rules for any language', () => {
    for (const targetLang of ['pt-BR', 'ja', 'en'])
      expect(buildSystemPrompt({ targetLang, glossary: [] })).toContain(
        'Never translate the speaker name or put it in your output.'
      )
  })
  it('ASS with Name: adds speaker to <target> and <context>; empty/generic omits attribute', () => {
    const ev = (start: string, name: string, text: string): string =>
      `Dialogue: 0,${start},0:00:59.00,Default,${name},0,0,0,,${text}`
    const doc = assFormat.parse(
      `[Events]\n${[
        ev('0:00:01.00', 'Kamina', 'Who the hell do you think I am?'),
        ev('0:00:02.00', 'Default', 'Row, row, fight the power!'),
        ev('0:00:03.00', '', 'Just believe in yourself.'),
        ev('0:00:04.00', 'Yoko', "I'm tired."),
        ev('0:00:05.00', 'Simon', 'Bro!')
      ].join('\n')}\n`
    )
    const hs = computeContextHashes(doc)
    const chunk = [hs[1], hs[2], hs[3]]
    const m = buildTranslateMessage({
      context: buildContext(hs, chunk, new Map([[1, 'Quem diabos você pensa que eu sou?']]), {
        before: 5,
        after: 2
      }),
      targets: chunk.map((u) => ({ cueId: u.cueId, payload: u.unit.payload, speaker: u.speaker }))
    })
    expect(m).toContain('<line id="1" speaker="Kamina"><source>')
    expect(m).toContain('<line id="5" speaker="Simon"><source>Bro!</source></line>')
    expect(m).toContain('<line id="2">Row, row, fight the power!</line>')
    expect(m).toContain('<line id="3">Just believe in yourself.</line>')
    expect(m).toContain(`<line id="4" speaker="Yoko">I'm tired.</line>`)
    expect(m).toMatchSnapshot()
  })
  it('escapes quotes, <, >, &, and line breaks; truncates at 60 characters', () => {
    expect(speakerAttrValue('Tom & "Jerry" <TL>')).toBe('Tom &amp; &quot;Jerry&quot; &lt;TL&gt;')
    expect(speakerAttrValue('A\nB\r\nC\u0000D E')).toBe('A B C D E')
    expect([...speakerAttrValue('é'.repeat(80))]).toHaveLength(60)
    // Truncate before escaping so XML entities are never split mid-sequence.
    expect(speakerAttrValue(`${'a'.repeat(59)}&b`)).toBe(`${'a'.repeat(59)}&amp;`)
    const m = buildTranslateMessage({
      context: {
        before: [{ cueId: 1, source: 'Hi', speaker: 'O\'Neil "the <Boss>" & co.' }],
        after: []
      },
      targets: [{ cueId: 2, payload: 'Yes.', speaker: 'Lt. "Ace"\nRiker' }]
    })
    expect(m).toMatchSnapshot()
    for (const [, v] of m.matchAll(/speaker="([^"]*)"/g)) {
      expect(v).not.toMatch(/[<>]/)
      expect(v.replace(/&(amp|quot|lt|gt);/g, '')).not.toContain('&')
    }
    expect(m.match(/speaker="/g)).toHaveLength(2)
  })
  it('includes speaker in repair messages', () => {
    const cue = srtFormat.parse('1\n00:00:01,000 --> 00:00:02,000\nHi\n').items[0] as Cue<unknown>
    const m = buildRepairMessage({
      context: { before: [], after: [] },
      failures: [{ unit: toTranslationUnit(cue)!, speaker: 'Nia', returned: '', issues: [] }]
    })
    expect(m).toContain('<line id="1" speaker="Nia">\n<source>Hi</source>')
  })
  it('keeps response unchanged: speaker is excluded from schema and validation', () => {
    expect(responseSchema([1, 2])).toEqual(responseSchema([1, 2]))
    expect(JSON.stringify(responseSchema([1, 2]))).not.toContain('speaker')
    // Models echoing the speaker name are handled as before (plain text / extra key), with no special rule.
    const echoed = parseTranslations(
      '{"1": "Kamina: Quem você pensa que eu sou?", "speaker": "Kamina"}',
      [1]
    )
    expect(echoed).toEqual({
      ok: true,
      values: new Map([[1, 'Kamina: Quem você pensa que eu sou?']]),
      missing: [],
      extra: ['speaker'],
      truncated: false
    })
  })
})

describe('responseSchema', () => {
  it('requires exact keys with no additional properties', () => {
    expect(responseSchema([3, 1])).toEqual({
      type: 'object',
      properties: { '3': { type: 'string' }, '1': { type: 'string' } },
      required: ['3', '1'],
      additionalProperties: false
    })
  })
})
