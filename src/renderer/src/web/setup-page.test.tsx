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
    render(<WebSetupPage legacyTokenRequired={false} onSubmit={onSubmit} />)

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
    expect(screen.queryByLabelText('Access token from the previous version')).toBeNull()
  })

  it('sends the previous access token after an upgrade and shows a refusal', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn().mockRejectedValueOnce(new IpcCallError('INVALID_TOKEN', 'bad token'))
    render(<WebSetupPage legacyTokenRequired onSubmit={onSubmit} />)

    await user.type(screen.getByLabelText('User name'), 'admin')
    await user.type(screen.getByLabelText('Password'), 'password123')
    await user.type(screen.getByLabelText('Confirm password'), 'password123')
    await user.click(screen.getByRole('button', { name: 'Save and continue' }))
    expect(onSubmit).not.toHaveBeenCalled()

    await user.type(screen.getByLabelText('Access token from the previous version'), ' old ')
    await user.click(screen.getByRole('button', { name: 'Save and continue' }))
    await waitFor(() =>
      expect(onSubmit).toHaveBeenCalledWith(expect.objectContaining({ legacyToken: 'old' }))
    )
    expect(
      await screen.findByText('The access token was not accepted. Check it and try again.')
    ).toBeTruthy()
  })
})
