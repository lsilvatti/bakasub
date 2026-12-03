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
    expect(
      screen.getByText('Printed in the server log at startup (docker logs bakasub).')
    ).toBeTruthy()
    await user.type(screen.getByLabelText('Setup code'), ' ABCD-EFGH ')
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
        password: 'short-enough',
        setupCode: 'ABCD-EFGH'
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

    const save = screen.getByRole('button', { name: 'Save and continue' }) as HTMLButtonElement
    expect(save.disabled).toBe(true)
    await user.type(screen.getByLabelText('Setup code'), 'abcd-efgh')
    await user.click(save)
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith({
        method: 'none',
        required: 'enabled',
        setupCode: 'abcd-efgh'
      })
    )
    expect(
      await screen.findByText('Access is already set up. Reload the page to sign in.')
    ).toBeTruthy()
  })

  it('shows a wrong code on the code field', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockRejectedValueOnce(new IpcCallError('INVALID_SETUP_CODE', 'wrong'))
    render(<WebSetupPage onSubmit={onSubmit} />)

    await user.click(screen.getByRole('combobox', { name: 'Sign-in' }))
    await user.click(await screen.findByRole('option', { name: 'No sign-in' }))
    await user.type(screen.getByLabelText('Setup code'), 'AAAA-AAAA')
    await user.click(screen.getByRole('button', { name: 'Save and continue' }))
    expect(
      await screen.findByText('Wrong setup code. Copy it again from the server log.')
    ).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
