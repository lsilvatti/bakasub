// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ApiKeyStatus, OpenSubtitlesStatus } from '@shared/ipc-contract'
import { markWebApp, resetRuntime } from '@renderer/lib/runtime'
import { installFakeApi, ok } from '@renderer/test/fake-api'
import '@renderer/i18n'
import { KeysSection } from './keys-section'

const warning = /API key and password are stored unprotected/

function setup(protection: ApiKeyStatus['protection'], os: OpenSubtitlesStatus): void {
  installFakeApi({
    settings: {
      apiKeyStatus: () => ok({ present: true, protection }),
      tmdbKeyStatus: () => ok({ present: false }),
      openSubtitlesStatus: () => ok(os)
    }
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <KeysSection />
    </QueryClientProvider>
  )
}

const openSubtitles = (): HTMLElement =>
  screen.getByRole('heading', { name: 'OpenSubtitles (optional)' }).closest('section')!

afterEach(() => {
  cleanup()
  resetRuntime()
})

describe('KeysSection: OpenSubtitles without a system keyring', () => {
  it('warns about the saved key and the password before signing in', async () => {
    setup('none', { keyPresent: true, username: null })
    await screen.findByRole('heading', { name: 'Account (optional)' })
    expect(await within(openSubtitles()).findByText(warning)).toBeTruthy()
    expect(within(openSubtitles()).getByLabelText('Password')).toBeTruthy()
    // Said once: the key-only warning is not repeated in this section.
    expect(within(openSubtitles()).queryByText(/The key is stored unprotected/)).toBeNull()
  })

  it('keeps the warning while signed in', async () => {
    setup('none', { keyPresent: true, username: 'rin' })
    expect(await screen.findByText('Signed in as rin')).toBeTruthy()
    expect(await within(openSubtitles()).findByText(warning)).toBeTruthy()
  })

  it('says nothing while there is no OpenSubtitles key', async () => {
    setup('none', { keyPresent: false, username: null })
    // The OpenRouter warning proves the protection status has arrived.
    expect(await screen.findByText(/The key is stored unprotected/)).toBeTruthy()
    expect(screen.queryByText(warning)).toBeNull()
  })

  it('shows no warning when the system has a keyring', async () => {
    setup('os', { keyPresent: true, username: 'rin' })
    expect(await screen.findByText('Signed in as rin')).toBeTruthy()
    // Both "saved" boxes on screen: the OpenRouter status (which carries the protection) arrived.
    await waitFor(() => expect(screen.getAllByText('Key saved')).toHaveLength(2))
    expect(screen.queryByText(/without system protection/)).toBeNull()
  })
})

describe('KeysSection: Dashboard API key in web mode', () => {
  it('generates, reveals once, rotates and removes the read-only API key', async () => {
    markWebApp()
    const user = userEvent.setup()
    const rotate = vi
      .fn()
      .mockImplementationOnce(() => ok({ present: true as const, key: 'bsk_first_key_123456' }))
      .mockImplementationOnce(() => ok({ present: true as const, key: 'bsk_second_key_789012' }))
    const clear = vi.fn(() => ok({ present: false }))
    installFakeApi({
      settings: {
        apiKeyStatus: () => ok({ present: true, protection: 'os' }),
        tmdbKeyStatus: () => ok({ present: false }),
        openSubtitlesStatus: () => ok({ keyPresent: false, username: null }),
        dashboardKeyStatus: () => ok({ present: false }),
        rotateDashboardKey: rotate,
        clearDashboardKey: clear
      }
    })
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <KeysSection />
      </QueryClientProvider>
    )

    const genBtn = await screen.findByRole('button', { name: 'Generate API key' })
    await user.click(genBtn)
    expect(await screen.findByText('bsk_first_key_123456')).toBeTruthy()
    expect(screen.getByText('API key active')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Rotate key' }))
    expect(await screen.findByText('bsk_second_key_789012')).toBeTruthy()

    const dashboardSection = screen
      .getByRole('heading', { name: 'Dashboard API key' })
      .closest('section')!
    await user.click(within(dashboardSection).getByRole('button', { name: 'Remove key' }))
    await waitFor(() =>
      expect(
        within(dashboardSection).getByRole('button', { name: 'Generate API key' })
      ).toBeTruthy()
    )
    expect(screen.queryByText('bsk_second_key_789012')).toBeNull()
  })
})
