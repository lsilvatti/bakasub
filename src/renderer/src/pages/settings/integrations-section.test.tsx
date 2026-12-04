// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  IntegrationNotifyAttempt,
  IntegrationSetRequest,
  IntegrationState,
  JellyfinLibraryFolder,
  JellyfinServerInfo
} from '@shared/ipc-contract'
import { App } from '@renderer/app/app'
import { createAppRouter } from '@renderer/app/router'
import { i18n } from '@renderer/i18n'
import { IpcCallError } from '@renderer/lib/ipc'
import { markWebApp, resetRuntime } from '@renderer/lib/runtime'
import { installFakeApi, ok } from '@renderer/test/fake-api'
import { onboardedSettings } from '@renderer/test/fixtures'
import { IntegrationsSection } from './integrations-section'

interface SetupOptions {
  initial?: Partial<IntegrationState>
  folders?: JellyfinLibraryFolder[]
  lastAttempt?: IntegrationNotifyAttempt | null
  testResult?: JellyfinServerInfo | { code: string; message: string }
  refreshError?: { code: string; message: string }
}

interface SetupResult {
  get: ReturnType<typeof vi.fn>
  set: ReturnType<typeof vi.fn>
  clearKey: ReturnType<typeof vi.fn>
  jellyfinTest: ReturnType<typeof vi.fn>
  jellyfinFolders: ReturnType<typeof vi.fn>
  jellyfinRefresh: ReturnType<typeof vi.fn>
  lastAttempt: ReturnType<typeof vi.fn>
  secretLog: string[]
}

function setupIntegrations(opts: SetupOptions = {}): SetupResult {
  let state: IntegrationState = {
    enabled: false,
    url: '',
    pathMappings: [],
    hasKey: false,
    ...opts.initial
  }
  const secretLog: string[] = []

  const get = vi.fn(async () => ok({ ...state, pathMappings: [...state.pathMappings] }))
  const set = vi.fn(async (input: IntegrationSetRequest) => {
    if (typeof input.apiKey === 'string') secretLog.push(input.apiKey)
    state = {
      enabled: input.enabled ?? state.enabled,
      url: input.url ?? state.url,
      pathMappings: input.pathMappings ? [...input.pathMappings] : [...state.pathMappings],
      hasKey: input.apiKey === null ? false : typeof input.apiKey === 'string' ? true : state.hasKey
    }
    return ok({ ...state, pathMappings: [...state.pathMappings] })
  })
  const clearKey = vi.fn(async () => {
    state = { ...state, hasKey: false }
    return ok({ ...state, pathMappings: [...state.pathMappings] })
  })
  const jellyfinTest = vi.fn(async () => {
    if (opts.testResult && 'code' in opts.testResult) {
      return { ok: false as const, error: opts.testResult }
    }
    return ok(opts.testResult ?? { serverName: 'MediaServer', version: '10.10.3' })
  })
  const jellyfinFolders = vi.fn(async () =>
    ok(
      opts.folders ?? [
        { name: 'Anime', locations: ['/data/anime'] },
        { name: 'Movies', locations: ['/data/movies'] }
      ]
    )
  )
  const jellyfinRefresh = vi.fn(async () => {
    if (opts.refreshError) return { ok: false as const, error: opts.refreshError }
    return ok({ refreshed: true as const })
  })
  const lastAttempt = vi.fn(async () => ok(opts.lastAttempt ?? null))

  installFakeApi({
    integrations: {
      get,
      set,
      clearKey,
      jellyfinTest,
      jellyfinFolders,
      jellyfinRefresh,
      lastAttempt
    }
  })

  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={queryClient}>
      <IntegrationsSection />
    </QueryClientProvider>
  )

  return {
    get,
    set,
    clearKey,
    jellyfinTest,
    jellyfinFolders,
    jellyfinRefresh,
    lastAttempt,
    secretLog
  }
}

afterEach(async () => {
  cleanup()
  resetRuntime()
  vi.unstubAllGlobals()
  await i18n.changeLanguage('en')
})

describe('IntegrationsSection', () => {
  it('renders sub-tabs with Jellyfin active and Bazarr/Sonarr/Radarr disabled as Soon', async () => {
    setupIntegrations()
    const tablist = await screen.findByRole('tablist', { name: 'Integrations' })
    const jellyfin = within(tablist).getByRole('tab', { name: 'Jellyfin' })
    expect(jellyfin.getAttribute('aria-selected')).toBe('true')
    for (const name of ['Bazarr', 'Sonarr', 'Radarr']) {
      const t = within(tablist).getByRole('tab', { name: new RegExp(name) }) as HTMLButtonElement
      expect(t.disabled).toBe(true)
      expect(within(t).getByText('Soon')).toBeTruthy()
    }
  })

  it('saves toggle, URL and write-only API key, and never renders the secret value', async () => {
    const user = userEvent.setup()
    const { set, clearKey } = setupIntegrations()

    const toggle = await screen.findByRole('switch', { name: 'Enable Jellyfin' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect((screen.getByLabelText('Server URL') as HTMLInputElement).disabled).toBe(true)

    await user.click(toggle)
    expect(set).toHaveBeenCalledWith({ id: 'jellyfin', enabled: true })
    await waitFor(() =>
      expect((screen.getByLabelText('Server URL') as HTMLInputElement).disabled).toBe(false)
    )

    const urlInput = screen.getByLabelText('Server URL')
    await user.type(urlInput, 'ftp://bad')
    expect(screen.getByText(/Use http:\/\/ or https:\/\//)).toBeTruthy()
    await user.tab()
    expect(set).toHaveBeenCalledTimes(1)

    await user.clear(urlInput)
    await user.type(urlInput, 'http://localhost:8096/')
    await user.tab()
    expect(set).toHaveBeenLastCalledWith({ id: 'jellyfin', url: 'http://localhost:8096' })

    const secret = 'jf-super-secret-token-999'
    const keyInput = screen.getByLabelText('API key')
    await user.type(keyInput, secret)
    await user.click(screen.getByRole('button', { name: 'Save key' }))

    expect(set).toHaveBeenLastCalledWith({ id: 'jellyfin', apiKey: secret })
    expect(await screen.findByText('Key saved')).toBeTruthy()
    // Secret must never come back or remain anywhere in the DOM.
    expect(document.body.innerHTML).not.toContain(secret)

    // Replace key + cancel returns to "Key saved"
    await user.click(screen.getByRole('button', { name: 'Replace key' }))
    expect(screen.getByLabelText('API key')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('Key saved')).toBeTruthy()

    // Remove key calls clearKey and returns to password input
    await user.click(screen.getByRole('button', { name: 'Remove key' }))
    expect(clearKey).toHaveBeenCalledWith('jellyfin')
    expect(await screen.findByLabelText('API key')).toBeTruthy()
    expect(screen.getByText('Save an API key to test the connection.')).toBeTruthy()
  })

  it('tests connection with success (showing server version and library folders) and with error', async () => {
    const user = userEvent.setup()
    const { jellyfinTest } = setupIntegrations({
      initial: { enabled: true, url: 'http://localhost:8096', hasKey: true },
      testResult: { serverName: 'HomeServer', version: '10.10.3' },
      folders: [
        { name: 'Anime', locations: ['/data/anime'] },
        { name: 'Series', locations: ['/data/tv'] }
      ]
    })

    const testBtn = await screen.findByRole('button', { name: 'Test' })
    await user.click(testBtn)
    expect(jellyfinTest).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Connected to HomeServer · Jellyfin 10.10.3')).toBeTruthy()
    expect(await screen.findByText('/data/anime')).toBeTruthy()
    expect(screen.getByText('/data/tv')).toBeTruthy()

    cleanup()
    setupIntegrations({
      initial: { enabled: true, url: 'http://localhost:8096', hasKey: true },
      testResult: { code: 'JELLYFIN_AUTH', message: '401' }
    })

    await user.click(await screen.findByRole('button', { name: 'Test' }))
    expect(
      await screen.findByText('Jellyfin rejected the API key. Check it in Settings → Integrations.')
    ).toBeTruthy()
  })

  it('adds, validates, saves and removes path mappings', async () => {
    const user = userEvent.setup()
    const { set } = setupIntegrations({
      initial: { enabled: true, url: 'http://localhost:8096', hasKey: true }
    })

    expect(await screen.findByText('No mappings. Paths are sent as they are.')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Add mapping' }))
    const from1 = screen.getByLabelText('In BakaSub 1')
    const to1 = screen.getByLabelText('In Jellyfin 1')

    // Rejects relative paths without calling integrations:set
    await user.type(from1, 'relative/anime')
    await user.type(to1, '/data/anime')
    await user.tab()
    expect(screen.getByText('Use an absolute folder path in BakaSub.')).toBeTruthy()
    expect(set).not.toHaveBeenCalled()

    await user.clear(from1)
    await user.type(from1, '/media/anime')
    await user.tab()
    expect(set).toHaveBeenCalledWith({
      id: 'jellyfin',
      pathMappings: [{ from: '/media/anime', to: '/data/anime' }]
    })

    // Remove the mapping
    await user.click(screen.getByRole('button', { name: 'Remove mapping 1' }))
    expect(set).toHaveBeenLastCalledWith({ id: 'jellyfin', pathMappings: [] })
    expect(await screen.findByText('No mappings. Paths are sent as they are.')).toBeTruthy()
  })

  it('shows last attempt status (post-job success/failure) and runs manual library refresh', async () => {
    const user = userEvent.setup()
    const { jellyfinRefresh } = setupIntegrations({
      initial: { enabled: true, url: 'http://localhost:8096', hasKey: true },
      lastAttempt: {
        at: new Date().toISOString(),
        ok: false,
        count: 2,
        error: 'JELLYFIN_UNREACHABLE'
      }
    })

    expect(
      await screen.findByText(/Failed to notify for 2 files \(unreachable\)\. Details in logs\./)
    ).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Refresh libraries' }))
    expect(jellyfinRefresh).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Just now · full refresh requested')).toBeTruthy()

    cleanup()
    setupIntegrations({
      initial: { enabled: true, url: 'http://localhost:8096', hasKey: true },
      refreshError: { code: 'JELLYFIN_TIMEOUT', message: 'timeout' }
    })
    await user.click(await screen.findByRole('button', { name: 'Refresh libraries' }))
    expect(await screen.findByText(/Jellyfin took too long to respond/)).toBeTruthy()
  })

  it('stays available in web mode and lists mounted server volumes', async () => {
    markWebApp()
    const fetchMock = vi.fn(async (url: string) => {
      if (String(url).startsWith('/api/fs/list')) {
        return new Response(
          JSON.stringify({
            ok: true,
            data: {
              path: null,
              parent: null,
              root: null,
              truncated: false,
              writable: false,
              entries: [
                { name: 'anime', path: '/media/anime', kind: 'folder' },
                { name: 'movies', path: '/media/movies', kind: 'folder' }
              ]
            }
          }),
          { status: 200 }
        )
      }
      return new Response(
        JSON.stringify({
          ok: true,
          data: { authenticated: true, setupRequired: false, method: 'none' }
        }),
        { status: 200 }
      )
    })
    vi.stubGlobal('fetch', fetchMock)

    installFakeApi({
      jobs: { list: () => ok([]) },
      sidecars: {
        check: () =>
          ok({
            checkedAt: '',
            manifestUpdatedAt: '',
            offline: false,
            installDir: '',
            tools: [],
            ready: true
          })
      },
      settings: {
        apiKeyStatus: () => ok({ present: true, protection: 'os' }),
        get: () => ok(onboardedSettings)
      },
      presets: { list: () => ok([]) },
      integrations: {
        get: () =>
          ok({ enabled: true, url: 'http://jellyfin:8096', pathMappings: [], hasKey: true }),
        jellyfinFolders: () => ok([{ name: 'Anime', locations: ['/data/anime'] }]),
        lastAttempt: () => ok(null)
      },
      app: {
        getInfo: () =>
          ok({
            name: 'BakaSub',
            version: '1.2.5',
            platform: 'linux',
            arch: 'x64',
            electron: '44',
            isDev: false,
            userDataPath: '/u'
          }),
        getUpdateState: () => ok({ state: 'not-available', current: '1.2.5' })
      }
    })

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createAppRouter({
      queryClient,
      history: createMemoryHistory({ initialEntries: ['/settings?tab=integrations'] })
    })
    render(<App queryClient={queryClient} router={router} />)

    expect(await screen.findByRole('tab', { name: 'Integrations' })).toBeTruthy()
    expect(await screen.findByText('Mounted server volumes')).toBeTruthy()
    expect(await screen.findByText('/media/anime')).toBeTruthy()
    expect(screen.getByText('/media/movies')).toBeTruthy()
    expect(await screen.findByText('/data/anime')).toBeTruthy()
  })

  it('handles IpcCallError when loading fails', async () => {
    installFakeApi({
      integrations: {
        get: () =>
          Promise.resolve({
            ok: false,
            error: { code: 'INTERNAL', message: 'boom' }
          })
      }
    })
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <IntegrationsSection />
      </QueryClientProvider>
    )
    expect(await screen.findByText(/Something went wrong inside BakaSub/)).toBeTruthy()
    expect(IpcCallError).toBeDefined()
  })

  it('commits a pending URL edit once and still runs Test when clicking Test directly from the URL input', async () => {
    const user = userEvent.setup()
    let state: IntegrationState = {
      enabled: true,
      url: 'http://old:8096',
      pathMappings: [],
      hasKey: true
    }
    let resolveSet!: (value: Awaited<ReturnType<typeof ok<IntegrationState>>>) => void
    const set = vi.fn(
      (input: IntegrationSetRequest) =>
        new Promise<Awaited<ReturnType<typeof ok<IntegrationState>>>>((resolve) => {
          state = { ...state, url: input.url ?? state.url }
          resolveSet = resolve
        })
    )
    const jellyfinTest = vi.fn(async () => ok({ serverName: 'NewServer', version: '10.10.3' }))
    const jellyfinFolders = vi.fn(async () => ok([]))

    installFakeApi({
      integrations: {
        get: async () => ok(state),
        set,
        clearKey: async () => ok(state),
        jellyfinTest,
        jellyfinFolders,
        jellyfinRefresh: async () => ok({ refreshed: true as const }),
        lastAttempt: async () => ok(null)
      }
    })

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <IntegrationsSection />
      </QueryClientProvider>
    )

    const urlInput = await screen.findByLabelText('Server URL')
    await user.clear(urlInput)
    await user.type(urlInput, 'http://new:8096/')

    // Clicking Test blurs the URL input (triggering commitUrl) before click fires.
    // The Test button must remain clickable and coalesce the URL save before testing.
    await user.click(screen.getByRole('button', { name: 'Test' }))
    expect(set).toHaveBeenCalledTimes(1)
    expect(set).toHaveBeenCalledWith({ id: 'jellyfin', url: 'http://new:8096' })
    expect(jellyfinTest).not.toHaveBeenCalled()

    resolveSet({ ok: true, data: state })
    expect(await screen.findByText('Connected to NewServer · Jellyfin 10.10.3')).toBeTruthy()
    expect(set).toHaveBeenCalledTimes(1)
    expect(jellyfinTest).toHaveBeenCalledTimes(1)
  })

  it('clears cached folders and connected state when URL or API key changes', async () => {
    const user = userEvent.setup()
    let state: IntegrationState = {
      enabled: true,
      url: 'http://good:8096',
      pathMappings: [],
      hasKey: true
    }
    const jellyfinFolders = vi.fn(async () => {
      if (state.url === 'http://good:8096') {
        return ok([{ name: 'Anime', locations: ['/data/old-anime'] }])
      }
      return { ok: false as const, error: { code: 'JELLYFIN_UNREACHABLE', message: 'down' } }
    })

    installFakeApi({
      integrations: {
        get: async () => ok(state),
        set: async (input) => {
          state = {
            ...state,
            url: input.url ?? state.url,
            hasKey: typeof input.apiKey === 'string' ? true : state.hasKey
          }
          return ok(state)
        },
        clearKey: async () => ok(state),
        jellyfinTest: async () => ok({ serverName: 'Good', version: '10.10.3' }),
        jellyfinFolders,
        jellyfinRefresh: async () => ok({ refreshed: true as const }),
        lastAttempt: async () => ok(null)
      }
    })

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <IntegrationsSection />
      </QueryClientProvider>
    )

    expect(await screen.findByText('/data/old-anime')).toBeTruthy()

    const urlInput = screen.getByLabelText('Server URL')
    await user.clear(urlInput)
    await user.type(urlInput, 'http://bad:8096')
    await user.tab()

    await waitFor(() => {
      expect(screen.queryByText('/data/old-anime')).toBeNull()
    })
    expect(
      await screen.findByText(
        'Could not reach the Jellyfin server. Check the URL and whether it is running.'
      )
    ).toBeTruthy()
  })

  it('keeps normalized saved mappings when an empty draft row exists below', async () => {
    const user = userEvent.setup()
    let state: IntegrationState = {
      enabled: true,
      url: 'http://localhost:8096',
      pathMappings: [],
      hasKey: true
    }
    installFakeApi({
      integrations: {
        get: async () => ok(state),
        set: async (input) => {
          const normalized = (input.pathMappings ?? state.pathMappings).map((m) => ({
            from: m.from.replace(/\/+$/, ''),
            to: m.to.replace(/\/+$/, '')
          }))
          state = { ...state, pathMappings: normalized }
          return ok(state)
        },
        clearKey: async () => ok(state),
        jellyfinTest: async () => ok({ serverName: 'JF', version: '10.10.3' }),
        jellyfinFolders: async () => ok([]),
        jellyfinRefresh: async () => ok({ refreshed: true as const }),
        lastAttempt: async () => ok(null)
      }
    })

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    render(
      <QueryClientProvider client={queryClient}>
        <IntegrationsSection />
      </QueryClientProvider>
    )

    await user.click(await screen.findByRole('button', { name: 'Add mapping' }))
    await user.click(screen.getByRole('button', { name: 'Add mapping' }))

    const from1 = screen.getByLabelText('In BakaSub 1') as HTMLInputElement
    const to1 = screen.getByLabelText('In Jellyfin 1') as HTMLInputElement
    await user.type(from1, '/media/anime/')
    await user.type(to1, '/data/anime/')
    await user.tab()

    await waitFor(() => {
      expect(from1.value).toBe('/media/anime')
      expect(to1.value).toBe('/data/anime')
    })
    expect(screen.getByLabelText('In BakaSub 2')).toBeTruthy()
  })

  it('updates last attempt status live via integrations:attempt and announces connected tab state', async () => {
    const fake = installFakeApi({
      jobs: { list: () => ok([]) },
      sidecars: {
        check: () =>
          ok({
            checkedAt: '',
            manifestUpdatedAt: '',
            offline: false,
            installDir: '',
            tools: [],
            ready: true
          })
      },
      settings: {
        apiKeyStatus: () => ok({ present: true, protection: 'os' }),
        get: () => ok(onboardedSettings)
      },
      presets: { list: () => ok([]) },
      integrations: {
        get: () =>
          ok({ enabled: true, url: 'http://localhost:8096', pathMappings: [], hasKey: true }),
        jellyfinFolders: () => ok([{ name: 'Anime', locations: ['/media/anime'] }]),
        lastAttempt: () => ok(null)
      },
      app: {
        getInfo: () =>
          ok({
            name: 'BakaSub',
            version: '1.2.5',
            platform: 'linux',
            arch: 'x64',
            electron: '44',
            isDev: false,
            userDataPath: '/u'
          }),
        getUpdateState: () => ok({ state: 'not-available', current: '1.2.5' })
      }
    })

    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createAppRouter({
      queryClient,
      history: createMemoryHistory({ initialEntries: ['/settings?tab=integrations'] })
    })
    render(<App queryClient={queryClient} router={router} />)

    expect(await screen.findByText('No updates sent yet.')).toBeTruthy()
    expect(await screen.findByText('/media/anime')).toBeTruthy()
    expect(await screen.findByRole('tab', { name: 'Jellyfin (connected)' })).toBeTruthy()

    fake.emit('integrations:attempt', {
      id: 'jellyfin',
      attempt: { at: new Date().toISOString(), ok: true, count: 3 }
    })

    expect(await screen.findByText(/3 files sent/)).toBeTruthy()
  })
})
