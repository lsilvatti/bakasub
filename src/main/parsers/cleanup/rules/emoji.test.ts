import { describe, expect, it } from 'vitest'
import { cleaned, EMOJI, TAGS, type TextFormat } from '../test-support'

const FORMATS: readonly TextFormat[] = ['srt', 'vtt']

describe.each(FORMATS)('remove emoji: %s', (format) => {
  it.each([
    ['Oi 😀 você', 'Oi você'],
    ['😀 Oi', 'Oi'],
    ['Oi 😀', 'Oi'],
    ['Oi😀', 'Oi'],
    ['Vai 🇧🇷 já', 'Vai já'],
    ['A 👨‍👩‍👧 B', 'A B'],
    ['A 👍🏽', 'A'],
    ['a🏽', 'a'],
    ['Time 🏴󠁧󠁢󠁥󠁮󠁧󠁿 ganha', 'Time ganha'],
    ['Aperte 1️⃣ agora', 'Aperte agora'],
    ['Aperte #⃣ agora', 'Aperte agora'],
    ['A ❤️ B', 'A B'],
    ['A ♥️ B', 'A B'],
    ['©️ Estúdio', 'Estúdio'],
    ['<i>😀</i> Oi', 'Oi'],
    ['<b><i>😀</i></b>Oi', 'Oi'],
    ['a <i>😀</i> b', 'a b'],
    ['Oi 😀<i> você</i>', 'Oi <i>você</i>'],
    ['<i>😀 Oi</i>', '<i>Oi</i>'],
    ['<i>Oi 😀</i>', '<i>Oi</i>'],
    ['<i>😀\nOi</i>', '<i>Oi</i>'],
    ['<i>Oi\n😀</i>', '<i>Oi</i>'],
    ['A\n😀\nB', 'A\nB'],
    ['<b></b>x  y\nOi 😀', '<b></b>x  y\nOi'],
    ['😀 7', '7']
  ])('%j → %j', (input, expected) => {
    expect(cleaned(format, input, EMOJI)).toBe(expected)
  })

  it.each([
    '♪ lá lá ♪',
    '♫ lá',
    'Eu ♥ você',
    'Marca © ® ™',
    '⌚︎ agora',
    'Sala 12 #3 *',
    '...',
    '♪',
    'A  B'
  ])('leaves %j unchanged', (input) => {
    expect(cleaned(format, input, EMOJI)).toBe(input)
  })

  it.each(['😀', '😀 !!!', '- 😀\n- 🎉', '♪ 🎵', '<i>😀</i>'])(
    'drops %j when no letters or digits remain',
    (input) => {
      expect(cleaned(format, input, EMOJI)).toBeNull()
    }
  )

  it('removes tags and emoji together when both rules are enabled', () => {
    const both = { ...TAGS, removeEmoji: true }
    expect(cleaned(format, '<i>Oi 😀</i>', both)).toBe('Oi')
    expect(cleaned(format, '<i>😀</i>', both)).toBeNull()
  })

  it('removes emoji formed after stripping tags', () => {
    expect(cleaned(format, 'A ❤<b></b>️ B', { ...TAGS, removeEmoji: true })).toBe('A B')
  })
})

describe('remove emoji: edge cases', () => {
  it('SRT: moves a kept override from an emptied line to the next line', () => {
    expect(cleaned('srt', '{\\an8}😀\nOi', EMOJI)).toBe('{\\an8}Oi')
  })

  it('SRT: escapes a line that would otherwise become a timing', () => {
    expect(cleaned('srt', '😀00:00:09,000 --> 00:00:10,000', EMOJI)).toBe(
      '00:00:09,000 -> 00:00:10,000'
    )
  })

  it('VTT: removes entity-encoded emoji and escapes edited text', () => {
    expect(cleaned('vtt', '&#x1F600; Tom &amp; Jerry', EMOJI)).toBe('Tom &amp; Jerry')
    expect(cleaned('vtt', '<i>A &lt; B</i> 😀', EMOJI)).toBe('<i>A &lt; B</i>')
    expect(cleaned('vtt', '😀00:09.000 --> 00:10.000', EMOJI)).toBe('00:09.000 --&gt; 00:10.000')
  })

  it('does not overflow the stack with thousands of nested tag pairs', () => {
    const nested = `${'<i>'.repeat(5000)}😀${'</i>'.repeat(5000)}Oi`
    expect(cleaned('srt', nested, EMOJI)).toBe('Oi')
  })

  it('VTT: does not collapse non-breaking spaces', () => {
    expect(cleaned('vtt', 'A&nbsp;&nbsp;B 😀', EMOJI)).toBe('A&nbsp;&nbsp;B')
  })
})
