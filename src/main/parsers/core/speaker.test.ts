import { describe, expect, it } from 'vitest'
import { isGenericActor, speakerOf } from './speaker'

describe('speakerOf', () => {
  it('normalizes real names (trim, collapsed whitespace)', () => {
    expect(speakerOf('  Kamina ')).toBe('Kamina')
    expect(speakerOf('Yoko\t  Littner')).toBe('Yoko Littner')
    expect(speakerOf('Jose\u0301')).toBe('José')
    expect(speakerOf('Ki\0ra')).toBe('Ki ra')
    expect(speakerOf('KAMINA')).toBe('KAMINA')
  })
  it('returns undefined for missing, empty, generic, or letterless values', () => {
    for (const v of [
      undefined,
      '',
      '   ',
      'Default',
      'NTP',
      'main',
      ' MAIN ',
      'Signs',
      'TL Note',
      '---',
      '1',
      '??'
    ])
      expect(speakerOf(v), String(v)).toBeUndefined()
  })
  it('isGenericActor only accepts names with letters outside the blocklist', () => {
    expect(isGenericActor('Simon')).toBe(false)
    expect(isGenericActor('Narrator')).toBe(false)
    expect(isGenericActor('default')).toBe(true)
  })
})
