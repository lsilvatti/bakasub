// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@renderer/i18n'
import { PresetPicker } from './preset-step'

vi.mock('@renderer/data/settings', () => ({
  useSettings: () => ({ data: { 'translation.defaultPresetId': 'c1' } })
}))
vi.mock('@renderer/data/presets', () => ({
  usePresets: () => ({
    data: [
      {
        id: 'c1',
        builtin: false,
        name: 'Mine',
        mediaType: 'series',
        temperature: 0.4,
        prompt: '',
        glossary: [],
        copiedFrom: null,
        createdAt: null
      }
    ]
  })
}))
vi.mock('@renderer/data/models', () => ({ useModels: () => ({ data: undefined }) }))

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

describe('PresetPicker', () => {
  it.each([
    ['en', 'Balanced'],
    ['pt-BR', 'Equilibrado']
  ])('shows the fidelity in the app language (%s)', async (lang, shown) => {
    await i18n.changeLanguage(lang)
    render(<PresetPicker value={null} onChange={() => undefined} />)
    expect(screen.getByText(shown)).toBeTruthy()
  })
})
