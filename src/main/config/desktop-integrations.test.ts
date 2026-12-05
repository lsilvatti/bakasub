import { describe, expect, it } from 'vitest'
import { DESKTOP_INTEGRATIONS_ENV, resolveDesktopIntegrationsEnabled } from './desktop-integrations'

describe('resolveDesktopIntegrationsEnabled', () => {
  it('defaults to false when env var is missing or blank', () => {
    expect(resolveDesktopIntegrationsEnabled({})).toBe(false)
    expect(resolveDesktopIntegrationsEnabled({ [DESKTOP_INTEGRATIONS_ENV]: '' })).toBe(false)
    expect(resolveDesktopIntegrationsEnabled({ [DESKTOP_INTEGRATIONS_ENV]: '   ' })).toBe(false)
  })

  it('accepts truthy developer overrides regardless of case or whitespace', () => {
    for (const val of ['1', 'true', 'TRUE', ' yes ', 'on']) {
      expect(resolveDesktopIntegrationsEnabled({ [DESKTOP_INTEGRATIONS_ENV]: val })).toBe(true)
    }
  })

  it('rejects falsy or unrecognized values', () => {
    for (const val of ['0', 'false', 'no', 'off', 'enabled']) {
      expect(resolveDesktopIntegrationsEnabled({ [DESKTOP_INTEGRATIONS_ENV]: val })).toBe(false)
    }
  })
})
