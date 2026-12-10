import { describe, expect, it } from 'vitest'
import { formatAssTime, parseAssTime } from './time'

describe('parseAssTime', () => {
  it('parses canonical H:MM:SS.cc', () => {
    expect(parseAssTime('0:01:02.50')).toEqual({
      timecode: { ms: 62500, raw: '0:01:02.50' },
      canonical: true
    })
  })
  it('treats multi-digit hours as canonical', () => {
    expect(parseAssTime('10:00:00.00')?.timecode.ms).toBe(36_000_000)
  })
  it('parses 1- and 3-digit fractions as non-canonical', () => {
    expect(parseAssTime('0:00:01.5')).toMatchObject({ timecode: { ms: 1500 }, canonical: false })
    expect(parseAssTime('0:00:01.123')).toMatchObject({ timecode: { ms: 1123 }, canonical: false })
  })
  it('parses missing fraction and surrounding spaces as non-canonical while preserving raw', () => {
    expect(parseAssTime(' 0:00:01 ')).toEqual({
      timecode: { ms: 1000, raw: ' 0:00:01 ' },
      canonical: false
    })
  })
  it('returns null for invalid input', () => {
    for (const s of ['', 'abc', '1:2', '0:00:01,00', '0:00:01.0000', '-0:00:01.00'])
      expect(parseAssTime(s)).toBeNull()
  })
})

describe('formatAssTime', () => {
  it('truncates to centiseconds', () => {
    expect(formatAssTime(62_509)).toBe('0:01:02.50')
    expect(formatAssTime(0)).toBe('0:00:00.00')
    expect(formatAssTime(36_000_000)).toBe('10:00:00.00')
  })
})
