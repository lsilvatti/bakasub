// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '@renderer/i18n'
import { IpcCallError } from '@renderer/lib/ipc'
import { WebLoginPage } from './login-page'

afterEach(cleanup)

describe('WebLoginPage', () => {
  it('submits the user name and password and disables empty submission', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn(async () => undefined)
    render(<WebLoginPage onSubmit={onSubmit} />)

    const button = screen.getByRole('button', { name: 'Sign in' })
    expect((button as HTMLButtonElement).disabled).toBe(true)

    await user.type(screen.getByLabelText('User name'), '  admin  ')
    expect((button as HTMLButtonElement).disabled).toBe(true)
    await user.type(screen.getByLabelText('Password'), 'password123')
    expect((button as HTMLButtonElement).disabled).toBe(false)
    await user.click(button)

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('admin', 'password123'))
  })

  it('shows localized error messages for 401 and 429 failures', async () => {
    const user = userEvent.setup()
    const onSubmit = vi
      .fn()
      .mockRejectedValueOnce(new IpcCallError('INVALID_CREDENTIALS', 'bad password'))
      .mockRejectedValueOnce(new IpcCallError('RATE_LIMITED', 'slow down'))
    render(<WebLoginPage onSubmit={onSubmit} />)

    await user.type(screen.getByLabelText('User name'), 'admin')
    await user.type(screen.getByLabelText('Password'), 'wrong')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(await screen.findByText('Wrong user name or password.')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(
      await screen.findByText('Too many failed attempts. Wait a moment and try again.')
    ).toBeTruthy()
  })
})
