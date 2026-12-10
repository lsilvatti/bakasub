import { describe, expect, it } from 'vitest'
import { br, tag, text } from '../core/nodes'
import { nodesRaw } from '../core/nodes'
import { lexInline } from './inline-lexer'

describe('lexInline (ASS)', () => {
  it('lexes override, text, and \\N', () => {
    expect(lexInline('{\\an8}Olá\\Nmundo')).toEqual([
      tag('{\\an8}', '', 'override'),
      text('Olá'),
      br('\\N'),
      text('mundo')
    ])
  })
  it('treats lowercase \\n as line break and keeps \\h in text', () => {
    expect(lexInline('a\\nb\\hc')).toEqual([text('a'), br('\\n'), text('b\\hc')])
  })
  it('treats any {…} as a tag, including comments without backslash', () => {
    expect(lexInline('{nota} x')).toEqual([tag('{nota}', '', 'override'), text(' x')])
  })
  it('turns a single boolean tag block into an open/close pair and multi-tag blocks into overrides', () => {
    expect(lexInline('{\\i1}a{\\i0}')).toEqual([
      tag('{\\i1}', 'i', 'open'),
      text('a'),
      tag('{\\i0}', 'i', 'close')
    ])
    expect(lexInline('{\\i1\\b1}a')[0]).toEqual(tag('{\\i1\\b1}', '', 'override'))
    expect(lexInline('{\\b700}a')[0]).toEqual(tag('{\\b700}', '', 'override'))
  })
  it('treats unclosed { as text', () => {
    expect(lexInline('a { b')).toEqual([text('a { b')])
  })
  it('reproduces the input verbatim', () => {
    const s = '{\\k20}Ka{\\k30}ra\\N{x}\\h{ y'
    expect(nodesRaw(lexInline(s))).toBe(s)
  })
})
