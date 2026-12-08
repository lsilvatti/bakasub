// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { i18n } from '@renderer/i18n'
import { StepBar } from './step-bar'

const STEPS = ['files', 'tracks', 'works', 'preset', 'output'] as const
type Step = (typeof STEPS)[number]

const LABELS: Record<Step, string> = {
  files: 'Files',
  tracks: 'Tracks',
  works: 'Titles',
  preset: 'Preset & context',
  output: 'Output'
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('StepBar', () => {
  it('uses a single horizontally scrollable snap strip on mobile and wraps on sm+', () => {
    render(
      <I18nextProvider i18n={i18n}>
        <StepBar
          steps={STEPS}
          current="works"
          label={(s) => LABELS[s]}
          done={(s) => s === 'files' || s === 'tracks'}
          reachable={(s) => s !== 'output'}
          onGo={() => undefined}
        />
      </I18nextProvider>
    )

    const list = screen.getByRole('list', { name: 'Steps' })
    expect(list.className).toContain('flex-nowrap')
    expect(list.className).toContain('overflow-x-auto')
    expect(list.className).toContain('snap-x')
    expect(list.className).toContain('sm:flex-wrap')

    const active = screen.getByRole('button', { name: /Titles/ })
    expect(active.getAttribute('aria-current')).toBe('step')
    expect(active.className).toContain('px-2.5')
    expect(active.className).toContain('py-1.5')
    expect(active.className).toContain('text-xs')
    expect(active.className).toContain('whitespace-nowrap')
    expect(active.className).toContain('sm:px-3.5')
    expect(active.className).toContain('sm:text-sm')
  })

  it('calls onGo for reachable steps and scrolls active step horizontally when overflowing', async () => {
    const onGo = vi.fn()
    const { rerender } = render(
      <I18nextProvider i18n={i18n}>
        <StepBar
          steps={STEPS}
          current="files"
          label={(s) => LABELS[s]}
          done={() => false}
          reachable={(s) => s === 'files' || s === 'tracks'}
          onGo={onGo}
        />
      </I18nextProvider>
    )

    await userEvent.click(screen.getByRole('button', { name: /Tracks/ }))
    expect(onGo).toHaveBeenCalledWith('tracks')
    expect((screen.getByRole('button', { name: /Output/ }) as HTMLButtonElement).disabled).toBe(
      true
    )

    const list = screen.getByRole('list', { name: 'Steps' })
    Object.defineProperty(list, 'scrollWidth', { configurable: true, value: 520 })
    Object.defineProperty(list, 'clientWidth', { configurable: true, value: 300 })
    const scrollTo = vi.fn()
    list.scrollTo = scrollTo

    rerender(
      <I18nextProvider i18n={i18n}>
        <StepBar
          steps={STEPS}
          current="output"
          label={(s) => LABELS[s]}
          done={(s) => s !== 'output'}
          reachable={() => true}
          onGo={onGo}
        />
      </I18nextProvider>
    )

    expect(scrollTo).toHaveBeenCalledWith(expect.objectContaining({ left: expect.any(Number) }))
  })
})
