import { describe, expect, it } from 'vitest'
import { resolveTab } from './tabs'

describe('resolveTab', () => {
  it('keeps current tabs', () => {
    for (const id of ['general', 'translation', 'keys', 'integrations', 'advanced', 'about'])
      expect(resolveTab(id)).toBe(id)
  })

  it('maps the tabs that moved', () => {
    expect(resolveTab('cache')).toBe('translation')
    expect(resolveTab('tools')).toBe('advanced')
  })

  it('falls back to General when integrations are disabled', () => {
    expect(resolveTab('integrations', { integrationsEnabled: false })).toBe('general')
    expect(resolveTab('integrations', { integrationsEnabled: true })).toBe('integrations')
  })

  it('falls back to General', () => {
    expect(resolveTab(undefined)).toBe('general')
    expect(resolveTab('nope')).toBe('general')
    expect(resolveTab('constructor')).toBe('general')
  })
})
