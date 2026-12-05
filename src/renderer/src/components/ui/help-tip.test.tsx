// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '@renderer/i18n'
import { HelpTip } from './help-tip'

afterEach(cleanup)

describe('HelpTip', () => {
  it('opens via tap/click using a Popover while preserving accessible description', async () => {
    const parentClick = vi.fn()
    render(
      <div onClick={parentClick}>
        <HelpTip>Explains this setting in detail.</HelpTip>
      </div>
    )

    const button = screen.getByRole('button', { name: 'What is this?' })
    expect(button.getAttribute('aria-expanded')).toBe('false')
    expect(button.getAttribute('aria-describedby')).toBeTruthy()
    expect(button.className).toContain('size-6')
    expect(button.className).toContain('sm:size-4')
    expect(button.className).toContain('before:-inset-2')

    const descId = button.getAttribute('aria-describedby')!
    expect(document.getElementById(descId)?.textContent).toBe('Explains this setting in detail.')

    await userEvent.click(button)
    expect(button.getAttribute('aria-expanded')).toBe('true')
    expect(parentClick).not.toHaveBeenCalled()
    // Popover content is rendered in a portal with viewport clamping.
    const dialog = screen.getByRole('dialog')
    expect(dialog.textContent).toContain('Explains this setting in detail.')
    expect(dialog.className).toContain('calc(100vw-2rem)')
  })
})
