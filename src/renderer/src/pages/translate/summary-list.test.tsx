// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@renderer/i18n'
import { SummaryList } from './summary-list'
import type { SummaryRow } from './summary-rows'

const STEPS = ['file', 'preset', 'output'] as const
type Step = (typeof STEPS)[number]

const ROWS: SummaryRow<Step>[] = [
  { step: 'file', label: 'File', value: 'ep01.en.srt', mono: true },
  {
    step: 'preset',
    label: 'Into',
    value: 'Brazilian Portuguese',
    warn: 'Already has a Brazilian Portuguese subtitle'
  }
]

function stubMatchMedia(matches: boolean): void {
  vi.stubGlobal('matchMedia', () => ({
    matches,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn()
  }))
}

function renderSummary(onGo: (s: Step) => void = () => undefined): void {
  render(
    <I18nextProvider i18n={i18n}>
      <SummaryList
        id="wizard-summary"
        title="Summary"
        empty="Choose a file to get started."
        rows={ROWS}
        steps={STEPS}
        furthest={1}
        current="preset"
        stepLabel={(s) => s}
        canGo={() => true}
        onGo={onGo}
      />
    </I18nextProvider>
  )
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('SummaryList', () => {
  it('renders as a fixed side list without a collapse toggle on desktop (>= lg)', () => {
    stubMatchMedia(false)
    renderSummary()

    const aside = screen.getByRole('complementary', { name: 'Summary' })
    expect(aside.className).toContain('lg:sticky')
    expect(aside.className).toContain('lg:order-none')
    expect(within(aside).queryByRole('button', { expanded: false })).toBeNull()
    expect(within(aside).getByRole('button', { name: /^File:/ })).toBeTruthy()
    expect(within(aside).getByRole('button', { name: /^Into:/ })).toBeTruthy()
  })

  it('renders as a collapsible top disclosure below lg, keeping warnings visible and closing after navigation', async () => {
    stubMatchMedia(true)
    const onGo = vi.fn()
    renderSummary(onGo)

    const aside = screen.getByRole('complementary', { name: 'Summary' })
    expect(aside.className).toContain('order-first')
    expect(aside.className).toContain('lg:order-none')

    const toggle = within(aside).getByRole('button', { expanded: false })
    expect(toggle.textContent).toContain('Summary')
    expect(toggle.textContent).toContain('2 choices')
    expect(toggle.textContent).toContain('ep01.en.srt · Brazilian Portuguese')
    expect(toggle.textContent).toContain('Already has a Brazilian Portuguese subtitle')
    expect(within(aside).queryByRole('button', { name: /^File:/ })).toBeNull()

    await userEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    const fileRow = within(aside).getByRole('button', { name: /^File:/ })
    await userEvent.click(fileRow)

    expect(onGo).toHaveBeenCalledWith('file')
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
  })
})
