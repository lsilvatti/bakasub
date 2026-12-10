import { describe, expect, it } from 'vitest'
import { cuePlainText, normalizeForHash } from './plain-text'
import type { Node } from './types'

const t = (value: string): Node => ({ type: 'text', value })
const open = (name: string): Node => ({ type: 'tag', raw: `<${name}>`, name, kind: 'open' })
const close = (name: string): Node => ({ type: 'tag', raw: `</${name}>`, name, kind: 'close' })
const br: Node = { type: 'br', raw: '\n' }

describe('cuePlainText', () => {
  it('strips tags and joins text', () => {
    expect(cuePlainText({ nodes: [t('Olá '), open('i'), t('mundo'), close('i'), t('!')] })).toBe(
      'Olá mundo!'
    )
  })

  it('replaces line breaks with spaces', () => {
    expect(cuePlainText({ nodes: [t('- Oi'), br, t('- Olá')] })).toBe('- Oi - Olá')
  })

  it('returns an empty string for a cue without text', () => {
    expect(cuePlainText({ nodes: [open('i'), close('i')] })).toBe('')
  })
})

describe('cuePlainText: ASS', () => {
  it('converts \\h (ASS hard space) to a space', () => {
    expect(cuePlainText({ nodes: [t('Olá\\hmundo')] })).toBe('Olá mundo')
  })
})

describe('normalizeForHash', () => {
  it('NFC: composed and decomposed forms are equal', () => {
    expect(normalizeForHash('café')).toBe(normalizeForHash('café'))
    expect(normalizeForHash('café')).toBe('café')
  })
  it('converts \\h to space, collapses whitespace (including NBSP and tab), and trims', () => {
    expect(normalizeForHash('  Olá\\h\\h \tmundo  ')).toBe('Olá mundo')
  })
  it('preserves case and punctuation', () => {
    expect(normalizeForHash('OK.')).not.toBe(normalizeForHash('ok.'))
  })
  it('preserves payload markers', () => {
    expect(normalizeForHash('Olá  <g1>mundo</g1> <br/> x')).toBe('Olá <g1>mundo</g1> <br/> x')
  })
  it('is idempotent', () => {
    const s = ' a\\h b  c '
    expect(normalizeForHash(normalizeForHash(s))).toBe(normalizeForHash(s))
  })
})
