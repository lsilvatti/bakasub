import fc from 'fast-check'
import { describe, expect, it } from 'vitest'
import { br, nodesRaw, tag, text } from '../core/nodes'
import { lexInline } from './inline-lexer'

describe('lexInline: text and tags', () => {
  it('turns plain text into a single TextNode', () => {
    expect(lexInline('Olá, mundo!')).toEqual([text('Olá, mundo!')])
  })

  it('produces no nodes for empty string', () => {
    expect(lexInline('')).toEqual([])
  })

  it('parses opening and closing HTML-like tags', () => {
    expect(lexInline('Olá <i>mundo</i>, tudo bem?')).toEqual([
      text('Olá '),
      tag('<i>', 'i', 'open'),
      text('mundo'),
      tag('</i>', 'i', 'close'),
      text(', tudo bem?')
    ])
  })

  it.each(['b', 'u', 's', 'c', 'v', 'lang', 'font'])('recognizes <%s>', (name) => {
    expect(lexInline(`<${name}>x</${name}>`)).toEqual([
      tag(`<${name}>`, name, 'open'),
      text('x'),
      tag(`</${name}>`, name, 'close')
    ])
  })

  it('keeps attributes in raw and normalizes tag name to lowercase', () => {
    expect(lexInline('<FONT color="#ff0000">x</FONT>')).toEqual([
      tag('<FONT color="#ff0000">', 'font', 'open'),
      text('x'),
      tag('</FONT>', 'font', 'close')
    ])
    expect(lexInline('<v Roger>Oi</v>')[0]).toEqual(tag('<v Roger>', 'v', 'open'))
    expect(lexInline('<c.yellow>x</c>')[0]).toEqual(tag('<c.yellow>', 'c', 'open'))
  })

  it('parses ASS override with backslash as tag', () => {
    expect(lexInline('{\\an8}Texto')).toEqual([tag('{\\an8}', '', 'override'), text('Texto')])
    expect(lexInline('{\\an8\\pos(10,20)}x')[0]).toEqual(tag('{\\an8\\pos(10,20)}', '', 'override'))
  })

  it('treats braces without backslash as text (SDH: "{laughs}")', () => {
    expect(lexInline('{laughs} Oi')).toEqual([text('{laughs} Oi')])
  })
})

describe('lexInline: what is NOT a tag', () => {
  it.each(['<3', 'a < b', 'b > a', '<Nome>', '<br>', '<img src="x">', '<i', '<i/>', '<>', '< i>'])(
    'keeps %j as plain text',
    (s) => {
      expect(lexInline(s)).toEqual([text(s)])
    }
  )

  it('keeps HTML entities raw', () => {
    expect(lexInline('Tom &amp; Jerry &lt;3 &nbsp;')).toEqual([
      text('Tom &amp; Jerry &lt;3 &nbsp;')
    ])
  })

  it('does not match tags spanning multiple lines', () => {
    expect(lexInline('<font\ncolor="red">')).toEqual([
      text('<font'),
      br('\n'),
      text('color="red">')
    ])
  })

  it('does not fix unbalanced tags', () => {
    expect(lexInline('<i>a</b>')).toEqual([
      tag('<i>', 'i', 'open'),
      text('a'),
      tag('</b>', 'b', 'close')
    ])
  })
})

describe('lexInline: line breaks', () => {
  it('preserves the actual EOL of each break', () => {
    expect(lexInline('a\nb\r\nc\rd')).toEqual([
      text('a'),
      br('\n'),
      text('b'),
      br('\r\n'),
      text('c'),
      br('\r'),
      text('d')
    ])
  })

  it('handles dialogue with dashes', () => {
    expect(lexInline('- Oi\n- Olá')).toEqual([text('- Oi'), br('\n'), text('- Olá')])
  })
})

describe('lexInline: properties', () => {
  const alphabet = fc.constantFrom(
    '<',
    '>',
    '/',
    'i',
    'b',
    'font',
    ' ',
    '{',
    '}',
    '\\',
    'an8',
    '\n',
    '\r',
    '\r\n',
    'x',
    '&',
    '=',
    '"',
    'é',
    '.',
    'c',
    'v'
  )
  const input = fc.array(alphabet, { maxLength: 40 }).map((p) => p.join(''))

  it('concatenating raw values reproduces the input', () => {
    fc.assert(fc.property(input, (s) => nodesRaw(lexInline(s)) === s))
  })

  it('never emits empty or adjacent TextNodes', () => {
    fc.assert(
      fc.property(input, (s) => {
        const nodes = lexInline(s)
        return nodes.every(
          (n, k) => n.type !== 'text' || (n.value !== '' && nodes[k + 1]?.type !== 'text')
        )
      })
    )
  })

  it('round-trips arbitrary unicode strings', () => {
    fc.assert(fc.property(fc.string({ unit: 'binary' }), (s) => nodesRaw(lexInline(s)) === s))
  })
})
