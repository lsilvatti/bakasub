import { describe, expect, it } from 'vitest'
import { formatVttTimestamp, parseVttTiming } from './timing-line'

describe('parseVttTiming', () => {
  it('accepts mm:ss.ttt and hh:mm:ss.ttt and preserves raw settings', () => {
    const t = parseVttTiming('00:01.500 --> 01:02:03.004 align:start position:10%')!
    expect(t.start).toEqual({ ms: 1500, raw: '00:01.500' })
    expect(t.end).toEqual({ ms: 3_723_004, raw: '01:02:03.004' })
    expect(t.settings).toBe(' align:start position:10%')
    expect(t.quirks.format).toBe(false)
  })

  it('sets `settings` to empty string when none are present', () => {
    expect(parseVttTiming('00:01.000 --> 00:02.000')!.settings).toBe('')
  })

  it('flags non-canonical comma, padding, and spacing as format quirks', () => {
    for (const line of [
      '00:00:01,000 --> 00:00:02,000',
      '0:01.000 --> 00:02.000',
      '00:01.5 --> 00:02.000',
      '00:01 --> 00:02.000',
      '00:01.000-->00:02.000',
      ' 00:01.000 --> 00:02.000'
    ]) {
      expect(parseVttTiming(line)?.quirks.format, line).toBe(true)
    }
  })

  it('parses SRT commas as millisecond separators', () => {
    expect(parseVttTiming('00:00:01,250 --> 00:00:02,000')!.start.ms).toBe(1250)
  })

  it('rejects non-timing lines', () => {
    for (const line of ['', 'texto --> outro', '00:01.000 -> 00:02.000', 'NOTE 00:01.000'])
      expect(parseVttTiming(line), line).toBeNull()
  })

  it('rejects settings attached directly to the timestamp without a space', () => {
    expect(parseVttTiming('00:01.000 --> 00:02.000align:start')).toBeNull()
  })
})

describe('formatVttTimestamp', () => {
  it('omits hours below 1h unless explicitly requested', () => {
    expect(formatVttTimestamp(1500, false)).toBe('00:01.500')
    expect(formatVttTimestamp(1500, true)).toBe('00:00:01.500')
    expect(formatVttTimestamp(3_723_004, false)).toBe('01:02:03.004')
  })
})
