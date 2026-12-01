import { describe, expect, it } from 'vitest'
import { formatDecimal, formatEpisodeCost, formatInt, formatUsd, parseDecimal } from './format'

describe('formatUsd', () => {
  it('keeps enough digits for small values', () => {
    expect(formatUsd(0, 'en')).toBe('0.00')
    expect(formatUsd(0.0042, 'en')).toBe('0.0042')
    expect(formatUsd(0.0398, 'en')).toBe('0.040')
    expect(formatUsd(12.5, 'en')).toBe('12.50')
  })

  it('follows the app language for decimals and thousands', () => {
    expect(formatUsd(0, 'pt-BR')).toBe('0,00')
    expect(formatUsd(0.0042, 'pt-BR')).toBe('0,0042')
    expect(formatUsd(0.0398, 'pt-BR')).toBe('0,040')
    expect(formatUsd(1234.5, 'pt-BR')).toBe('1.234,50')
    expect(formatUsd(1234.5, 'en')).toBe('1,234.50')
  })
})

describe('formatInt and formatDecimal', () => {
  it('group thousands per language', () => {
    expect(formatInt(18342, 'en')).toBe('18,342')
    expect(formatInt(18342, 'pt-BR')).toBe('18.342')
  })

  it('formatDecimal keeps the value digits, in the app language', () => {
    expect(formatDecimal(0.4, 'en')).toBe('0.4')
    expect(formatDecimal(0.4, 'pt-BR')).toBe('0,4')
    expect(formatDecimal(0.45, 'pt-BR')).toBe('0,45')
    expect(formatDecimal(1234.25, 'pt-BR')).toBe('1.234,25')
  })

  it('formatDecimal can fix the digits and drop the grouping (editable fields)', () => {
    expect(formatDecimal(0.5, 'pt-BR', { digits: 2 })).toBe('0,50')
    expect(formatDecimal(1000, 'pt-BR', { grouping: false })).toBe('1000')
    expect(formatDecimal(1000.5, 'en', { grouping: false })).toBe('1000.5')
  })
})

describe('parseDecimal', () => {
  it('accepts a comma or a dot as the decimal separator', () => {
    expect(parseDecimal('0,4')).toBe(0.4)
    expect(parseDecimal('0.4')).toBe(0.4)
    expect(parseDecimal(' 12 ')).toBe(12)
    expect(parseDecimal(',5')).toBe(0.5)
    expect(parseDecimal('1,')).toBe(1)
    expect(parseDecimal('-1,5')).toBe(-1.5)
  })

  it('refuses anything else instead of guessing', () => {
    for (const bad of ['', ' ', ',', 'abc', '1.234,5', '1,2,3', '1e3', 'Infinity', '0x10', '1 000'])
      expect(parseDecimal(bad), bad).toBeNaN()
  })
})

describe('formatEpisodeCost', () => {
  it('formats money in the app language', () => {
    expect(formatEpisodeCost(0.0194, 'en')).toEqual({ value: '$0.02', under: false })
    expect(formatEpisodeCost(0.0194, 'pt-BR')).toEqual({ value: 'US$\u00a00,02', under: false })
    expect(formatEpisodeCost(1.5, 'pt-BR').value).toBe('US$\u00a01,50')
  })

  it('under a cent it says so instead of showing zero', () => {
    expect(formatEpisodeCost(0.004, 'en')).toEqual({ value: '$0.01', under: true })
  })
})
