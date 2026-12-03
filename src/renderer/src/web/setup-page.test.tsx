// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '@renderer/i18n'
import { IpcCallError } from '@renderer/lib/ipc'
import { WebSetupPage } from './setup-page'

afterEach(cleanup)

describe('WebSetupPage', () => {
  it('creates the user with a confirmed password', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn(async () => undefined)
    render(<WebSetupPage onSubmit={onSubmit} />)

    const save = screen.getByRole('button', { name: 'Save and continue' })
    await user.type(screen.getByLabelText('User name'), 'admin')
    await user.type(screen.getByLabelText('Password'), 'short')
    expect(screen.getByText('At least 8 characters.')).toBeTruthy()
    expect((save as HTMLButtonElement).disabled).toBe(true)

    await user.type(screen.getByLabelText('Password'), '-enough')
    await user.type(screen.getByLabelText('Confirm password'), 'short-enough')
    await user.click(save)
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        method: 'forms',
        required: 'enabled',
        username: 'admin',
        password: 'short-enough'
      })
    )
  })

  it('opens without sign-in after a warning, and shows a refusal', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockRejectedValueOnce(new IpcCallError('SETUP_DONE', 'done'))
    render(<WebSetupPage onSubmit={onSubmit} />)

    await user.click(screen.getByRole('combobox', { name: 'Sign-in' }))
    await user.click(await screen.findByRole('option', { name: 'No sign-in' }))
    expect(
      screen.getByText(
        'Anyone who can reach this address can use BakaSub and spend your OpenRouter credits.'
      )
    ).toBeTruthy()
    expect(screen.queryByLabelText('User name')).toBeNull()

    await user.click(screen.getByRole('button', { name: 'Save and continue' }))
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({ method: 'none', required: 'enabled' })
    )
    expect(
      await screen.findByText('Access is already set up. Reload the page to sign in.')
    ).toBeTruthy()
  })
})
