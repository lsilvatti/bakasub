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
  vi.unstubAllGlobals()
})

/** Fakes `GET` / `PUT /api/auth/config` of the server. */
function stubAccessRoutes(): ReturnType<typeof vi.fn> {
  let settings = { method: 'forms', required: 'enabled', username: 'admin' }
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/auth/config' && init?.method === 'PUT') {
      const { currentPassword, ...body } = JSON.parse(String(init.body)) as typeof settings & {
        currentPassword?: string
      }
      if (currentPassword !== 'password123')
        return new Response(
          JSON.stringify({ ok: false, error: { code: 'INVALID_CREDENTIALS', message: 'no' } }),
          { status: 401 }
        )
      settings = { ...settings, ...body, username: body.username ?? settings.username }
    }
    const data =
      url === '/api/auth/session'
        ? {
            authenticated: true,
            setupRequired: false,
            method: settings.method
          }
        : settings
    return new Response(JSON.stringify({ ok: true, data }), { status: 200 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function renderWebKeys(): void {
  markWebApp()
  installFakeApi({
    settings: {
      apiKeyStatus: () => ok({ present: true, protection: 'os' }),
      tmdbKeyStatus: () => ok({ present: false }),
      openSubtitlesStatus: () => ok({ keyPresent: false, username: null }),
      dashboardKeyStatus: () => ok({ present: false })
    }
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <KeysSection />
    </QueryClientProvider>
  )
}

const accessSection = (): HTMLElement =>
  screen.getByRole('heading', { name: 'Access' }).closest('section')!

describe('KeysSection: access in web mode', () => {
  it('shows the saved user and changes the password', async () => {
    const fetchMock = stubAccessRoutes()
    const user = userEvent.setup()
    renderWebKeys()

    const section = accessSection()
    const name = await within(section).findByLabelText('User name')
    expect((name as HTMLInputElement).value).toBe('admin')
    expect(within(section).getByText('Leave empty to keep the current password.')).toBeTruthy()

    await user.type(within(section).getByLabelText('New password'), 'new-password-1')
    await user.type(within(section).getByLabelText('Confirm password'), 'new-password-2')
    expect(within(section).getByText('The passwords do not match.')).toBeTruthy()
    const save = within(section).getByRole('button', { name: 'Save access' })
    expect((save as HTMLButtonElement).disabled).toBe(true)

    await user.clear(within(section).getByLabelText('Confirm password'))
    await user.type(within(section).getByLabelText('Confirm password'), 'new-password-1')
    expect((save as HTMLButtonElement).disabled).toBe(true)
    await user.type(within(section).getByLabelText('Current password'), 'password123')
    await user.click(save)
    expect(await screen.findByText('Access saved.')).toBeTruthy()
    const put = fetchMock.mock.calls.find(([, init]) => init?.method === 'PUT')
    expect(JSON.parse(String(put?.[1]?.body))).toEqual({
      method: 'forms',
      required: 'enabled',
      username: 'admin',
      password: 'new-password-1',
      currentPassword: 'password123'
    })
  })

  it('says the current password is wrong and keeps the person signed in', async () => {
    const fetchMock = stubAccessRoutes()
    const user = userEvent.setup()
    renderWebKeys()
    const section = accessSection()
    await within(section).findByLabelText('User name')
    await user.type(within(section).getByLabelText('Current password'), 'not-it')
    await user.click(within(section).getByRole('button', { name: 'Save access' }))
    expect(
      await within(section).findByText('Wrong password. Enter the one you use to sign in.')
    ).toBeTruthy()
    // A wrong current password is not a lost session: no new session check.
    expect(fetchMock.mock.calls.some(([url]) => url === '/api/auth/session')).toBe(false)
  })

  it('asks for a password when the user name changes', async () => {
    stubAccessRoutes()
    const user = userEvent.setup()
    renderWebKeys()
    const section = accessSection()
    const name = await within(section).findByLabelText('User name')
    await user.clear(name)
    await user.type(name, 'someone')
    expect(
      (within(section).getByRole('button', { name: 'Save access' }) as HTMLButtonElement).disabled
    ).toBe(true)
    expect(within(section).getByText('At least 8 characters.')).toBeTruthy()
  })

  it('is not shown on the desktop', async () => {
    installFakeApi({
      settings: {
        apiKeyStatus: () => ok({ present: true, protection: 'os' }),
        tmdbKeyStatus: () => ok({ present: false }),
        openSubtitlesStatus: () => ok({ keyPresent: false, username: null })
      }
    })
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <KeysSection />
      </QueryClientProvider>
    )
    await screen.findByRole('heading', { name: 'OpenSubtitles (optional)' })
    expect(screen.queryByRole('heading', { name: 'Access' })).toBeNull()
  })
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
    stubAccessRoutes()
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

    const rotateBtn = screen.getByRole('button', { name: 'Generate a new key' })
    expect(rotateBtn.parentElement?.className).toContain('flex-wrap')
    await user.click(rotateBtn)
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
