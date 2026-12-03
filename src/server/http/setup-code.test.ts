import { describe, expect, it } from 'vitest'
import { generateSetupCode, setupCodeMatches } from './setup-code'

describe('setup code', () => {
  it('is 8 base32 characters shown as two groups', () => {
    const codes = new Set(Array.from({ length: 50 }, generateSetupCode))
    for (const code of codes) expect(code).toMatch(/^[A-Z2-7]{4}-[A-Z2-7]{4}$/)
    expect(codes.size).toBeGreaterThan(45)
  })

  it('ignores case, spaces and dashes, nothing else', () => {
    expect(setupCodeMatches('abcd efgh', 'ABCD-EFGH')).toBe(true)
    expect(setupCodeMatches('ABCDEFGH', 'ABCD-EFGH')).toBe(true)
    expect(setupCodeMatches('ABCD-EFGX', 'ABCD-EFGH')).toBe(false)
    expect(setupCodeMatches('', 'ABCD-EFGH')).toBe(false)
  })
})
