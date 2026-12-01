// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type { ApiKeyStatus, OpenSubtitlesStatus } from '@shared/ipc-contract'
import { installFakeApi, ok } from '@renderer/test/fake-api'
import '@renderer/i18n'
import { KeysSection } from './keys-section'

const warning = /API key and the password are stored without system protection/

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

afterEach(cleanup)

describe('KeysSection: OpenSubtitles without a system keyring', () => {
  it('warns about the saved key and the password before signing in', async () => {
    setup('none', { keyPresent: true, username: null })
    await screen.findByRole('heading', { name: 'Account (optional)' })
    expect(await within(openSubtitles()).findByText(warning)).toBeTruthy()
    expect(within(openSubtitles()).getByLabelText('Password')).toBeTruthy()
    // Said once: the key-only warning is not repeated in this section.
    expect(within(openSubtitles()).queryByText(/so the key is stored/)).toBeNull()
  })

  it('keeps the warning while signed in', async () => {
    setup('none', { keyPresent: true, username: 'rin' })
    expect(await screen.findByText('Signed in as rin')).toBeTruthy()
    expect(await within(openSubtitles()).findByText(warning)).toBeTruthy()
  })

  it('says nothing while there is no OpenSubtitles key', async () => {
    setup('none', { keyPresent: false, username: null })
    // The OpenRouter warning proves the protection status has arrived.
    expect(await screen.findByText(/so the key is stored/)).toBeTruthy()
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
