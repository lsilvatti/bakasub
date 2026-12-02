// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '@renderer/i18n'
import { IpcCallError } from '@renderer/lib/ipc'
import { WebLoginPage } from './login-page'

afterEach(cleanup)

describe('WebLoginPage', () => {
  it('submits the entered token and disables empty submission', async () => {
    const user = userEvent.setup()
    const onSubmit = vi.fn(async () => undefined)
    render(<WebLoginPage onSubmit={onSubmit} />)

    const button = screen.getByRole('button', { name: 'Sign in' })
    expect((button as HTMLButtonElement).disabled).toBe(true)

    await user.type(screen.getByLabelText('Access token'), '  secret-token  ')
    expect((button as HTMLButtonElement).disabled).toBe(false)
    await user.click(button)

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('secret-token'))
  })

  it('shows localized error messages for 401 and 429 failures', async () => {
    const user = userEvent.setup()
    const onSubmit = vi
      .fn()
      .mockRejectedValueOnce(new IpcCallError('UNAUTHORIZED', 'bad token'))
      .mockRejectedValueOnce(new IpcCallError('RATE_LIMITED', 'slow down'))
    render(<WebLoginPage onSubmit={onSubmit} />)

    const input = screen.getByLabelText('Access token')
    await user.type(input, 'wrong')
    await user.click(screen.getByRole('button', { name: 'Sign in' }))

    expect(
      await screen.findByText('The token was not accepted. Check it and sign in again.')
    ).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Sign in' }))
    expect(
      await screen.findByText('Too many failed attempts. Wait a moment and try again.')
    ).toBeTruthy()
  })
})
