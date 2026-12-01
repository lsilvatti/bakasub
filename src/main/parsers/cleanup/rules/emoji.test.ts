import { describe, expect, it } from 'vitest'
import { cleaned, EMOJI, TAGS, type TextFormat } from '../test-support'

const FORMATS: readonly TextFormat[] = ['srt', 'vtt']

describe.each(FORMATS)('remover emojis: %s', (format) => {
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
  ])('%j fica como está', (input) => {
    expect(cleaned(format, input, EMOJI)).toBe(input)
  })

  it.each(['😀', '😀 !!!', '- 😀\n- 🎉', '♪ 🎵', '<i>😀</i>'])(
    '%j fica sem letra nem dígito: a fala sai',
    (input) => {
      expect(cleaned(format, input, EMOJI)).toBeNull()
    }
  )

  it('com as duas limpezas, tags e emojis saem juntos', () => {
    const both = { ...TAGS, removeEmoji: true }
    expect(cleaned(format, '<i>Oi 😀</i>', both)).toBe('Oi')
    expect(cleaned(format, '<i>😀</i>', both)).toBeNull()
  })

  it('emoji formado ao remover tags também sai', () => {
    expect(cleaned(format, 'A ❤<b></b>️ B', { ...TAGS, removeEmoji: true })).toBe('A B')
  })
})

describe('remover emojis: particularidades', () => {
  it('SRT: override mantido numa linha que ficou vazia passa para a seguinte', () => {
    expect(cleaned('srt', '{\\an8}😀\nOi', EMOJI)).toBe('{\\an8}Oi')
  })

  it('SRT: linha que vira um timing não quebra o arquivo', () => {
    expect(cleaned('srt', '😀00:00:09,000 --> 00:00:10,000', EMOJI)).toBe(
      '00:00:09,000 -> 00:00:10,000'
    )
  })

  it('VTT: emoji escrito como entidade sai, e o texto editado é escapado', () => {
    expect(cleaned('vtt', '&#x1F600; Tom &amp; Jerry', EMOJI)).toBe('Tom &amp; Jerry')
    expect(cleaned('vtt', '<i>A &lt; B</i> 😀', EMOJI)).toBe('<i>A &lt; B</i>')
    expect(cleaned('vtt', '😀00:09.000 --> 00:10.000', EMOJI)).toBe('00:09.000 --&gt; 00:10.000')
  })

  it('milhares de pares aninhados não estouram a pilha', () => {
    const nested = `${'<i>'.repeat(5000)}😀${'</i>'.repeat(5000)}Oi`
    expect(cleaned('srt', nested, EMOJI)).toBe('Oi')
  })

  it('VTT: espaço rígido não é colapsado', () => {
    expect(cleaned('vtt', 'A&nbsp;&nbsp;B 😀', EMOJI)).toBe('A&nbsp;&nbsp;B')
  })
})
