// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  ArrRootFolder,
  ArrTag,
  BazarrServerInfo,
  IntegrationId,
  IntegrationNotifyAttempt,
  IntegrationSetRequest,
  IntegrationState,
  JellyfinLibraryFolder,
  JellyfinServerInfo,
  PublicSettings,
  RadarrServerInfo,
  SonarrServerInfo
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
  initialById?: Partial<Record<IntegrationId, Partial<IntegrationState>>>
  folders?: JellyfinLibraryFolder[] | { code: string; message: string }
  lastAttempt?: IntegrationNotifyAttempt | null
  lastAttemptById?: Partial<Record<IntegrationId, IntegrationNotifyAttempt | null>>
  testResult?: JellyfinServerInfo | { code: string; message: string }
  bazarrTestResult?: BazarrServerInfo | { code: string; message: string }
  sonarrTestResult?: SonarrServerInfo | { code: string; message: string }
  radarrTestResult?: RadarrServerInfo | { code: string; message: string }
  sonarrFolders?: ArrRootFolder[] | { code: string; message: string }
  radarrFolders?: ArrRootFolder[] | { code: string; message: string }
  sonarrTags?: ArrTag[] | { code: string; message: string }
  radarrTags?: ArrTag[] | { code: string; message: string }
  settings?: Partial<PublicSettings>
  refreshError?: { code: string; message: string }
}

interface SetupResult {
  get: ReturnType<typeof vi.fn>
  set: ReturnType<typeof vi.fn>
  clearKey: ReturnType<typeof vi.fn>
  jellyfinTest: ReturnType<typeof vi.fn>
  jellyfinFolders: ReturnType<typeof vi.fn>
  jellyfinRefresh: ReturnType<typeof vi.fn>
  bazarrTest: ReturnType<typeof vi.fn>
  sonarrTest: ReturnType<typeof vi.fn>
  sonarrFolders: ReturnType<typeof vi.fn>
  sonarrTags: ReturnType<typeof vi.fn>
  radarrTest: ReturnType<typeof vi.fn>
  radarrFolders: ReturnType<typeof vi.fn>
  radarrTags: ReturnType<typeof vi.fn>
  lastAttempt: ReturnType<typeof vi.fn>
  secretLog: string[]
}

function emptyIntegration(): IntegrationState {
  return { enabled: false, url: '', pathMappings: [], hasKey: false }
}

function setupIntegrations(opts: SetupOptions = {}): SetupResult {
  const states: Record<IntegrationId, IntegrationState> = {
    jellyfin: { ...emptyIntegration(), ...opts.initial, ...opts.initialById?.jellyfin },
    bazarr: { ...emptyIntegration(), ...opts.initialById?.bazarr },
    sonarr: { ...emptyIntegration(), ...opts.initialById?.sonarr },
    radarr: { ...emptyIntegration(), ...opts.initialById?.radarr }
  }
  const secretLog: string[] = []

  const get = vi.fn(async (id: IntegrationId) => {
    const s = states[id]
    return ok({
      ...s,
      pathMappings: [...s.pathMappings],
      ...(s.tagTargetLangs ? { tagTargetLangs: s.tagTargetLangs.map((r) => ({ ...r })) } : {})
    })
  })
  const set = vi.fn(async (input: IntegrationSetRequest) => {
    if (typeof input.apiKey === 'string') secretLog.push(input.apiKey)
    const prev = states[input.id]
    const nextDefault =
      input.defaultTargetLang !== undefined ? input.defaultTargetLang : prev.defaultTargetLang
    const nextTagEnabled =
      input.tagTargetLangsEnabled !== undefined
        ? input.tagTargetLangsEnabled
        : prev.tagTargetLangsEnabled
    const nextTagRules =
      input.tagTargetLangs !== undefined ? input.tagTargetLangs : prev.tagTargetLangs
    const next: IntegrationState = {
      enabled: input.enabled ?? prev.enabled,
      url: input.url ?? prev.url,
      pathMappings: input.pathMappings ? [...input.pathMappings] : [...prev.pathMappings],
      ...(typeof nextDefault === 'string' ? { defaultTargetLang: nextDefault } : {}),
      ...(nextTagEnabled === true ? { tagTargetLangsEnabled: true } : {}),
      ...(nextTagRules && nextTagRules.length > 0
        ? { tagTargetLangs: nextTagRules.map((r) => ({ ...r })) }
        : {}),
      hasKey: input.apiKey === null ? false : typeof input.apiKey === 'string' ? true : prev.hasKey
    }
    states[input.id] = next
    return ok({
      ...next,
      pathMappings: [...next.pathMappings],
      ...(next.tagTargetLangs ? { tagTargetLangs: next.tagTargetLangs.map((r) => ({ ...r })) } : {})
    })
  })
  const clearKey = vi.fn(async (id: IntegrationId) => {
    states[id] = { ...states[id], hasKey: false }
    const s = states[id]
    return ok({ ...s, pathMappings: [...s.pathMappings] })
  })
  const jellyfinTest = vi.fn(async () => {
    if (opts.testResult && 'code' in opts.testResult) {
      return { ok: false as const, error: opts.testResult }
    }
    return ok(opts.testResult ?? { serverName: 'MediaServer', version: '10.10.3' })
  })
  const jellyfinFolders = vi.fn(async () => {
    if (opts.folders && !Array.isArray(opts.folders)) {
      return { ok: false as const, error: opts.folders }
    }
    return ok(
      opts.folders ?? [
        { name: 'Anime', locations: ['/data/anime'] },
        { name: 'Movies', locations: ['/data/movies'] }
      ]
    )
  })
  const jellyfinRefresh = vi.fn(async () => {
    if (opts.refreshError) return { ok: false as const, error: opts.refreshError }
    return ok({ refreshed: true as const })
  })
  const bazarrTest = vi.fn(async () => {
    if (opts.bazarrTestResult && 'code' in opts.bazarrTestResult) {
      return { ok: false as const, error: opts.bazarrTestResult }
    }
    return ok(opts.bazarrTestResult ?? { version: '1.4.5', embeddedSubs: 'enabled' as const })
  })
  const sonarrTest = vi.fn(async () => {
    if (opts.sonarrTestResult && 'code' in opts.sonarrTestResult) {
      return { ok: false as const, error: opts.sonarrTestResult }
    }
    return ok(opts.sonarrTestResult ?? { appName: 'Sonarr', version: '4.0.9.2244' })
  })
  const sonarrFolders = vi.fn(async () => {
    if (opts.sonarrFolders && !Array.isArray(opts.sonarrFolders)) {
      return { ok: false as const, error: opts.sonarrFolders }
    }
    return ok(opts.sonarrFolders ?? [{ id: 1, path: '/tv', accessible: true, freeSpace: 500_000 }])
  })
  const sonarrTags = vi.fn(async () => {
    if (opts.sonarrTags && !Array.isArray(opts.sonarrTags)) {
      return { ok: false as const, error: opts.sonarrTags }
    }
    return ok(opts.sonarrTags ?? [{ id: 1, label: 'anime' }])
  })
  const radarrTest = vi.fn(async () => {
    if (opts.radarrTestResult && 'code' in opts.radarrTestResult) {
      return { ok: false as const, error: opts.radarrTestResult }
    }
    return ok(opts.radarrTestResult ?? { appName: 'Radarr', version: '5.14.0.9383' })
  })
  const radarrFolders = vi.fn(async () => {
    if (opts.radarrFolders && !Array.isArray(opts.radarrFolders)) {
      return { ok: false as const, error: opts.radarrFolders }
    }
    return ok(
      opts.radarrFolders ?? [{ id: 1, path: '/movies', accessible: true, freeSpace: 900_000 }]
    )
  })
  const radarrTags = vi.fn(async () => {
    if (opts.radarrTags && !Array.isArray(opts.radarrTags)) {
      return { ok: false as const, error: opts.radarrTags }
    }
    return ok(opts.radarrTags ?? [{ id: 2, label: 'kids' }])
  })
  const lastAttempt = vi.fn(async (id: IntegrationId) =>
    ok(opts.lastAttemptById?.[id] ?? opts.lastAttempt ?? null)
  )

  installFakeApi({
    settings: {
      get: vi.fn(async () => ok({ ...onboardedSettings, ...opts.settings }))
    },
    integrations: {
      get,
      set,
      clearKey,
      jellyfinTest,
      jellyfinFolders,
      jellyfinRefresh,
      bazarrTest,
      sonarrTest,
      sonarrFolders,
      sonarrTags,
      radarrTest,
      radarrFolders,
      radarrTags,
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
    bazarrTest,
    sonarrTest,
    sonarrFolders,
    sonarrTags,
    radarrTest,
    radarrFolders,
    radarrTags,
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
  it('renders sub-tabs with Jellyfin active and Bazarr, Sonarr and Radarr enabled', async () => {
    setupIntegrations()
    const tablist = await screen.findByRole('tablist', { name: 'Integrations' })
    const jellyfin = within(tablist).getByRole('tab', { name: 'Jellyfin' })
    expect(jellyfin.getAttribute('aria-selected')).toBe('true')
    for (const name of ['Jellyfin', 'Bazarr', 'Sonarr', 'Radarr']) {
      const t = within(tablist).getByRole('tab', { name }) as HTMLButtonElement
      expect(t.disabled).toBe(false)
      expect(within(t).queryByText('Soon')).toBeNull()
    }
  })

  it('keeps Save as the only highlighted button and enables it only after a passing test for connection changes', async () => {
    const user = userEvent.setup()
    const { set, jellyfinTest } = setupIntegrations({
      initial: { enabled: true, url: 'http://localhost:8096', hasKey: true }
    })

    const saveBtn = (await screen.findByRole('button', { name: 'Save' })) as HTMLButtonElement
    const testBtn = screen.getByRole('button', { name: 'Test' })

    expect(saveBtn.disabled).toBe(true)
    expect(saveBtn.className).toContain('bg-brand')
    expect(testBtn.className).not.toContain('bg-brand')
    expect(screen.queryByText('Unsaved changes')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Discard changes' })).toBeNull()

    // Typing an equivalent URL (only trailing slash) does not mark dirty
    const urlInput = screen.getByLabelText('Server URL') as HTMLInputElement
    await user.type(urlInput, '/')
    expect(saveBtn.disabled).toBe(true)

    // Real URL change shows guidance and keeps Save disabled until Test passes
    await user.clear(urlInput)
    await user.type(urlInput, 'http://other:8096')
    await user.tab()
    expect(set).not.toHaveBeenCalled()
    expect(saveBtn.disabled).toBe(true)
    expect(screen.getByText('Test the connection to enable saving.')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Discard changes' })).toBeTruthy()

    // Passing Test on the draft unlocks Save without calling set yet
    await user.click(testBtn)
    expect(jellyfinTest).toHaveBeenCalledWith({ url: 'http://other:8096' })
    expect(set).not.toHaveBeenCalled()
    await waitFor(() => expect(saveBtn.disabled).toBe(false))
    expect(screen.getByText('Unsaved changes')).toBeTruthy()

    // Editing the URL again invalidates the passed test and disables Save
    await user.type(urlInput, '2')
    expect(saveBtn.disabled).toBe(true)
    expect(screen.getByText('Test the connection to enable saving.')).toBeTruthy()

    // Discarding restores saved value and disables Save
    await user.click(screen.getByRole('button', { name: 'Discard changes' }))
    expect(urlInput.value).toBe('http://localhost:8096')
    expect(saveBtn.disabled).toBe(true)
    expect(screen.queryByText('Unsaved changes')).toBeNull()
  })

  it('saves toggle immediately, tests draft URL/key before enabling Save, and never leaks the secret', async () => {
    const user = userEvent.setup()
    const { set, clearKey, jellyfinTest } = setupIntegrations()

    const toggle = await screen.findByRole('switch', { name: 'Enable Jellyfin' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect((screen.getByLabelText('Server URL') as HTMLInputElement).disabled).toBe(true)

    await user.click(toggle)
    expect(set).toHaveBeenCalledWith({ id: 'jellyfin', enabled: true })
    await waitFor(() =>
      expect((screen.getByLabelText('Server URL') as HTMLInputElement).disabled).toBe(false)
    )

    const saveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
    const testBtn = screen.getByRole('button', { name: 'Test' }) as HTMLButtonElement
    const urlInput = screen.getByLabelText('Server URL')
    await user.type(urlInput, 'ftp://bad')
    expect(screen.getByText(/Use http:\/\/ or https:\/\//)).toBeTruthy()
    expect(testBtn.disabled).toBe(true)
    expect(saveBtn.disabled).toBe(true)

    await user.clear(urlInput)
    await user.type(urlInput, 'http://localhost:8096/')

    const secret = 'jf-super-secret-token-999'
    const keyInput = screen.getByLabelText('API key')
    await user.type(keyInput, secret)
    expect(set).toHaveBeenCalledTimes(1)
    expect(testBtn.disabled).toBe(false)
    expect(saveBtn.disabled).toBe(true)

    await user.click(testBtn)
    expect(jellyfinTest).toHaveBeenCalledWith({
      url: 'http://localhost:8096',
      apiKey: secret
    })
    expect(set).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Connected to MediaServer · Jellyfin 10.10.3')).toBeTruthy()
    expect(saveBtn.disabled).toBe(false)

    await user.click(saveBtn)
    expect(set).toHaveBeenLastCalledWith({
      id: 'jellyfin',
      url: 'http://localhost:8096',
      apiKey: secret
    })
    expect(await screen.findByText('Key saved')).toBeTruthy()
    expect(saveBtn.disabled).toBe(true)
    // Secret must never come back or remain anywhere in the DOM.
    expect(document.body.innerHTML).not.toContain(secret)

    // Replace key + cancel returns to "Key saved" without marking dirty
    await user.click(screen.getByRole('button', { name: 'Replace key' }))
    expect(screen.getByLabelText('API key')).toBeTruthy()
    await user.type(screen.getByLabelText('API key'), 'another-key')
    expect(saveBtn.disabled).toBe(true)
    expect(screen.getByText('Test the connection to enable saving.')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.getByText('Key saved')).toBeTruthy()
    expect(saveBtn.disabled).toBe(true)

    // Remove key calls clearKey and returns to password input
    await user.click(screen.getByRole('button', { name: 'Remove key' }))
    expect(clearKey).toHaveBeenCalledWith('jellyfin')
    expect(await screen.findByLabelText('API key')).toBeTruthy()
    expect(screen.getByText('Save an API key to test the connection.')).toBeTruthy()
  })

  it('keeps Save disabled when the connection test fails', async () => {
    const user = userEvent.setup()
    const { set } = setupIntegrations({
      initial: { enabled: true, url: 'http://localhost:8096', hasKey: true },
      testResult: { code: 'JELLYFIN_AUTH', message: '401' }
    })

    const urlInput = await screen.findByLabelText('Server URL')
    await user.clear(urlInput)
    await user.type(urlInput, 'http://new:8096')

    const saveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
    await user.click(screen.getByRole('button', { name: 'Test' }))
    expect(
      await screen.findByText('Jellyfin rejected the API key. Check it in Settings → Integrations.')
    ).toBeTruthy()
    expect(saveBtn.disabled).toBe(true)
    expect(set).not.toHaveBeenCalled()
  })

  it('tests connection with success (showing server version and library folders)', async () => {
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
    expect(jellyfinTest).toHaveBeenCalledWith(undefined)
    expect(await screen.findByText('Connected to HomeServer · Jellyfin 10.10.3')).toBeTruthy()
    expect(await screen.findByText('/data/anime')).toBeTruthy()
    expect(screen.getByText('/data/tv')).toBeTruthy()
  })

  it('enables Save directly for path-mapping edits when connected, and requires test if unreachable', async () => {
    const user = userEvent.setup()
    const { set } = setupIntegrations({
      initial: { enabled: true, url: 'http://localhost:8096', hasKey: true }
    })

    // Wait for folders query to resolve so integration is connected
    expect(await screen.findByText('/data/anime')).toBeTruthy()
    const saveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
    expect(saveBtn.disabled).toBe(true)

    // Adding an empty draft row does not enable Save until edited
    await user.click(screen.getByRole('button', { name: 'Add mapping' }))
    expect(saveBtn.disabled).toBe(true)

    const from1 = screen.getByLabelText('In BakaSub 1')
    const to1 = screen.getByLabelText('In Jellyfin 1')

    // Rejects relative paths on Save without calling integrations:set
    await user.type(from1, 'relative/anime')
    await user.type(to1, '/data/anime')
    await user.tab()
    expect(set).not.toHaveBeenCalled()
    expect(saveBtn.disabled).toBe(false)

    await user.click(saveBtn)
    expect(screen.getByText('Use an absolute folder path in BakaSub.')).toBeTruthy()
    expect(set).not.toHaveBeenCalled()

    await user.clear(from1)
    await user.type(from1, '/media/anime')
    await user.click(saveBtn)
    expect(set).toHaveBeenCalledWith({
      id: 'jellyfin',
      pathMappings: [{ from: '/media/anime', to: '/data/anime' }]
    })
    await waitFor(() => expect(saveBtn.disabled).toBe(true))

    // Remove the mapping and save
    await user.click(screen.getByRole('button', { name: 'Remove mapping 1' }))
    expect(await screen.findByText('No mappings. Paths are sent as they are.')).toBeTruthy()
    expect(saveBtn.disabled).toBe(false)
    await user.click(saveBtn)
    expect(set).toHaveBeenLastCalledWith({ id: 'jellyfin', pathMappings: [] })
    await waitFor(() => expect(saveBtn.disabled).toBe(true))

    // If initial folders query failed (not connected), mapping edits require Test before Save
    cleanup()
    setupIntegrations({
      initial: { enabled: true, url: 'http://localhost:8096', hasKey: true },
      folders: { code: 'JELLYFIN_UNREACHABLE', message: 'down' }
    })
    expect(
      await screen.findByText(
        'Could not reach the Jellyfin server. Check the URL and whether it is running.'
      )
    ).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Add mapping' }))
    await user.type(screen.getByLabelText('In BakaSub 1'), '/media/a')
    await user.type(screen.getByLabelText('In Jellyfin 1'), '/data/a')
    const offlineSaveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
    expect(offlineSaveBtn.disabled).toBe(true)
    expect(screen.getByText('Test the connection to enable saving.')).toBeTruthy()

    await user.click(screen.getByRole('button', { name: 'Test' }))
    await waitFor(() => expect(offlineSaveBtn.disabled).toBe(false))
  })

  it('validates and saves * wildcard path mappings while rejecting ** and unmatched target *', async () => {
    const user = userEvent.setup()
    const { set } = setupIntegrations({
      initial: { enabled: true, url: 'http://localhost:8096', hasKey: true },
      folders: [{ name: 'Anime', locations: ['/data/anime'] }]
    })

    expect(await screen.findByText('/data/anime')).toBeTruthy()
    await user.click(screen.getByRole('button', { name: 'Add mapping' }))

    const from1 = screen.getByLabelText('In BakaSub 1')
    const to1 = screen.getByLabelText('In Jellyfin 1')
    const saveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement

    // Rejects ** double wildcard
    await user.type(from1, '/mnt/**/anime')
    await user.type(to1, '/data/anime')
    await user.click(saveBtn)
    expect(screen.getByText('Use a single * instead of **.')).toBeTruthy()
    expect(set).not.toHaveBeenCalled()

    // Rejects more * in target than source
    await user.clear(from1)
    await user.type(from1, '/mnt/anime')
    await user.clear(to1)
    await user.type(to1, '/data/*')
    await user.click(saveBtn)
    expect(screen.getByText('Each * here needs a matching * in the other path.')).toBeTruthy()
    expect(set).not.toHaveBeenCalled()

    // Accepts matching * wildcard and saves
    await user.clear(from1)
    await user.type(from1, '/mnt/*/anime')
    await user.click(saveBtn)
    expect(set).toHaveBeenCalledWith({
      id: 'jellyfin',
      pathMappings: [{ from: '/mnt/*/anime', to: '/data/*' }]
    })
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
    expect(await screen.findByText('Server folders')).toBeTruthy()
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

  it('clears cached folders when saved URL changes after passing Test and Save', async () => {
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
    await user.click(screen.getByRole('button', { name: 'Test' }))
    await user.click(await screen.findByRole('button', { name: 'Save' }))

    await waitFor(() => {
      expect(screen.queryByText('/data/old-anime')).toBeNull()
    })
    expect(
      await screen.findByText(
        'Could not reach the Jellyfin server. Check the URL and whether it is running.'
      )
    ).toBeTruthy()
  })

  it('normalizes saved mappings and clears trailing empty draft rows on Save', async () => {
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
    const saveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
    await waitFor(() => expect(saveBtn.disabled).toBe(false))
    await user.click(saveBtn)

    await waitFor(() => {
      expect(from1.value).toBe('/media/anime')
      expect(to1.value).toBe('/data/anime')
    })
    expect(screen.queryByLabelText('In BakaSub 2')).toBeNull()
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
            userDataPath: '/u',
            integrationsEnabled: true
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

describe('IntegrationsSection — Bazarr sub-tab', () => {
  async function openBazarrTab(user: ReturnType<typeof userEvent.setup>): Promise<void> {
    const tablist = await screen.findByRole('tablist', { name: 'Integrations' })
    await user.click(within(tablist).getByRole('tab', { name: /Bazarr/ }))
  }

  it('saves toggle immediately, tests draft URL/key before enabling Save, and never leaks the secret', async () => {
    const user = userEvent.setup()
    const { set, clearKey, bazarrTest } = setupIntegrations({
      bazarrTestResult: { version: '1.4.5', embeddedSubs: 'enabled' }
    })
    await openBazarrTab(user)

    const toggle = await screen.findByRole('switch', { name: 'Enable Bazarr' })
    expect(toggle.getAttribute('aria-checked')).toBe('false')
    expect((screen.getByLabelText('Server URL') as HTMLInputElement).disabled).toBe(true)

    await user.click(toggle)
    expect(set).toHaveBeenCalledWith({ id: 'bazarr', enabled: true })
    await waitFor(() =>
      expect((screen.getByLabelText('Server URL') as HTMLInputElement).disabled).toBe(false)
    )

    const saveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
    const testBtn = screen.getByRole('button', { name: 'Test' }) as HTMLButtonElement
    await user.type(screen.getByLabelText('Server URL'), 'http://localhost:6767/')

    const secret = 'bz-super-secret-token-777'
    await user.type(screen.getByLabelText('API key'), secret)
    expect(testBtn.disabled).toBe(false)
    expect(saveBtn.disabled).toBe(true)

    await user.click(testBtn)
    expect(bazarrTest).toHaveBeenCalledWith({
      url: 'http://localhost:6767',
      apiKey: secret
    })
    expect(await screen.findByText('Connected · Bazarr 1.4.5')).toBeTruthy()
    expect(saveBtn.disabled).toBe(false)

    await user.click(saveBtn)
    expect(set).toHaveBeenLastCalledWith({
      id: 'bazarr',
      url: 'http://localhost:6767',
      apiKey: secret
    })
    expect(await screen.findByText('Key saved')).toBeTruthy()
    expect(saveBtn.disabled).toBe(true)
    expect(document.body.innerHTML).not.toContain(secret)

    await user.click(screen.getByRole('button', { name: 'Remove key' }))
    expect(clearKey).toHaveBeenCalledWith('bazarr')
    expect(await screen.findByLabelText('API key')).toBeTruthy()
  })

  it('shows embedded-subtitles warning only when embeddedSubs is disabled, never when unknown or enabled', async () => {
    const user = userEvent.setup()

    // 1. embeddedSubs === 'disabled' -> warning appears after Test (and in pt-BR matches exact copy)
    setupIntegrations({
      initialById: { bazarr: { enabled: true, url: 'http://localhost:6767', hasKey: true } },
      bazarrTestResult: { version: '1.4.5', embeddedSubs: 'disabled' }
    })
    await openBazarrTab(user)
    await user.click(await screen.findByRole('button', { name: 'Test' }))
    expect(await screen.findByText('Connected · Bazarr 1.4.5')).toBeTruthy()
    expect(screen.getByText('“Use Embedded Subtitles” is off in Bazarr')).toBeTruthy()
    expect(
      screen.getByText(
        'With this option off, Bazarr cannot see subtitles BakaSub embeds in MKV files and may download another.'
      )
    ).toBeTruthy()

    await i18n.changeLanguage('pt-BR')
    expect(screen.getByText('“Usar legendas embutidas” está desligado no Bazarr')).toBeTruthy()
    expect(
      screen.getByText(
        'Com essa opção desligada, o Bazarr não vê as legendas que o BakaSub embute no MKV e pode baixar outra.'
      )
    ).toBeTruthy()

    // Editing URL hides the stale warning until the new connection is tested
    await i18n.changeLanguage('en')
    const urlInput = screen.getByLabelText('Server URL')
    await user.type(urlInput, '2')
    expect(screen.queryByText('“Use Embedded Subtitles” is off in Bazarr')).toBeNull()

    // 2. embeddedSubs === 'unknown' -> warning must NOT appear
    cleanup()
    setupIntegrations({
      initialById: { bazarr: { enabled: true, url: 'http://localhost:6767', hasKey: true } },
      bazarrTestResult: { version: '1.4.5', embeddedSubs: 'unknown' }
    })
    await openBazarrTab(user)
    await user.click(await screen.findByRole('button', { name: 'Test' }))
    expect(await screen.findByText('Connected · Bazarr 1.4.5')).toBeTruthy()
    expect(screen.queryByText(/Use Embedded Subtitles/i)).toBeNull()
    expect(screen.queryByText(/cannot see subtitles BakaSub embeds/i)).toBeNull()

    // 3. embeddedSubs === 'enabled' -> warning must NOT appear
    cleanup()
    setupIntegrations({
      initialById: { bazarr: { enabled: true, url: 'http://localhost:6767', hasKey: true } },
      bazarrTestResult: { version: '1.4.5', embeddedSubs: 'enabled' }
    })
    await openBazarrTab(user)
    await user.click(await screen.findByRole('button', { name: 'Test' }))
    expect(await screen.findByText('Connected · Bazarr 1.4.5')).toBeTruthy()
    expect(screen.queryByText(/Use Embedded Subtitles/i)).toBeNull()
  })

  it('maps Bazarr → BakaSub paths, validates both directions, and enables Save when connected', async () => {
    const user = userEvent.setup()
    const { set } = setupIntegrations({
      initialById: { bazarr: { enabled: true, url: 'http://localhost:6767', hasKey: true } },
      bazarrTestResult: { version: '1.4.5', embeddedSubs: 'enabled' }
    })
    await openBazarrTab(user)

    // Connected via initial probe -> Bazarr tab shows connected state and mapping Save enables directly
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: 'Bazarr (connected)' })).toBeTruthy()
    )

    await user.click(screen.getByRole('button', { name: 'Add mapping' }))
    const from1 = screen.getByLabelText('In Bazarr 1')
    const to1 = screen.getByLabelText('In BakaSub 1')
    const saveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement

    await user.type(from1, 'relative/tv')
    await user.type(to1, '/media/tv')
    await user.click(saveBtn)
    expect(screen.getByText('Use an absolute folder path in Bazarr.')).toBeTruthy()
    expect(set).not.toHaveBeenCalled()

    await user.clear(from1)
    await user.type(from1, '/data/tv')
    await user.clear(to1)
    await user.type(to1, 'relative/local')
    await user.click(saveBtn)
    expect(screen.getByText('Use an absolute folder path in BakaSub.')).toBeTruthy()
    expect(set).not.toHaveBeenCalled()

    await user.clear(to1)
    await user.type(to1, '/media/tv')
    await user.click(saveBtn)
    expect(set).toHaveBeenCalledWith({
      id: 'bazarr',
      pathMappings: [{ from: '/data/tv', to: '/media/tv' }]
    })
  })

  it('shows last attempt status for Bazarr (failure, empty, and live event)', async () => {
    const user = userEvent.setup()
    setupIntegrations({
      initialById: { bazarr: { enabled: true, url: 'http://localhost:6767', hasKey: true } },
      lastAttemptById: {
        bazarr: {
          at: new Date().toISOString(),
          ok: false,
          count: 2,
          error: 'BAZARR_UNREACHABLE'
        }
      }
    })
    await openBazarrTab(user)
    expect(
      await screen.findByText(/Failed to notify for 2 files \(unreachable\)\. Details in logs\./)
    ).toBeTruthy()

    cleanup()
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
        get: async (id: IntegrationId) =>
          ok(
            id === 'bazarr'
              ? { enabled: true, url: 'http://bazarr:6767', pathMappings: [], hasKey: true }
              : emptyIntegration()
          ),
        bazarrTest: async () => ok({ version: '1.4.5', embeddedSubs: 'enabled' as const }),
        lastAttempt: async () => ok(null)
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
            userDataPath: '/u',
            integrationsEnabled: true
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
    await openBazarrTab(user)
    expect(await screen.findByText('No scans requested yet.')).toBeTruthy()
    expect(await screen.findByRole('tab', { name: 'Bazarr (connected)' })).toBeTruthy()

    fake.emit('integrations:attempt', {
      id: 'bazarr',
      attempt: { at: new Date().toISOString(), ok: true, count: 1 }
    })
    expect(await screen.findByText(/1 title scanned/)).toBeTruthy()
  })

  it('renders mounted server volumes on Bazarr sub-tab in web mode', async () => {
    const user = userEvent.setup()
    markWebApp()
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              ok: true,
              data: {
                path: null,
                parent: null,
                root: null,
                truncated: false,
                writable: false,
                entries: [{ name: 'anime', path: '/media/anime', kind: 'folder' }]
              }
            }),
            { status: 200 }
          )
      )
    )
    setupIntegrations({
      initialById: { bazarr: { enabled: true, url: 'http://bazarr:6767', hasKey: true } }
    })
    await openBazarrTab(user)

    expect(await screen.findByText('Server folders')).toBeTruthy()
    expect(await screen.findByText('/media/anime')).toBeTruthy()
  })
})

describe('IntegrationsSection — Sonarr and Radarr sub-tabs', () => {
  const ARR_CASES = [
    {
      id: 'sonarr' as const,
      name: 'Sonarr',
      port: 8989,
      version: '4.0.9.2244',
      rootPath: '/tv',
      mappedTo: '/media/tv',
      unsupportedCode: 'SONARR_UNSUPPORTED_VERSION',
      unsupportedEn: 'Sonarr must be version 3 or newer. Update Sonarr and try again.',
      unsupportedPt:
        'O Sonarr precisa estar na versão 3 ou superior. Atualize o Sonarr e tente de novo.',
      unreachableCode: 'SONARR_UNREACHABLE',
      unreachableEn: 'Could not reach the Sonarr server. Check the URL and whether it is running.',
      neverText: 'No rescans requested yet.',
      sentMatch: /2 series rescanned/
    },
    {
      id: 'radarr' as const,
      name: 'Radarr',
      port: 7878,
      version: '5.14.0.9383',
      rootPath: '/movies',
      mappedTo: '/media/movies',
      unsupportedCode: 'RADARR_UNSUPPORTED_VERSION',
      unsupportedEn: 'Radarr must be version 3 or newer. Update Radarr and try again.',
      unsupportedPt:
        'O Radarr precisa estar na versão 3 ou superior. Atualize o Radarr e tente de novo.',
      unreachableCode: 'RADARR_UNREACHABLE',
      unreachableEn: 'Could not reach the Radarr server. Check the URL and whether it is running.',
      neverText: 'No rescans requested yet.',
      sentMatch: /2 movies rescanned/
    }
  ] as const

  async function openArrTab(
    user: ReturnType<typeof userEvent.setup>,
    name: 'Sonarr' | 'Radarr'
  ): Promise<void> {
    const tablist = await screen.findByRole('tablist', { name: 'Integrations' })
    await user.click(within(tablist).getByRole('tab', { name: new RegExp(`^${name}`) }))
  }

  for (const svc of ARR_CASES) {
    it(`${svc.name}: saves toggle, tests draft URL/key, shows root folders before Save, and keeps key write-only`, async () => {
      const user = userEvent.setup()
      const res = setupIntegrations()
      const testMock = svc.id === 'sonarr' ? res.sonarrTest : res.radarrTest
      const foldersMock = svc.id === 'sonarr' ? res.sonarrFolders : res.radarrFolders
      await openArrTab(user, svc.name)

      const toggle = await screen.findByRole('switch', { name: `Enable ${svc.name}` })
      expect(toggle.getAttribute('aria-checked')).toBe('false')
      expect((screen.getByLabelText('Server URL') as HTMLInputElement).disabled).toBe(true)

      await user.click(toggle)
      expect(res.set).toHaveBeenCalledWith({ id: svc.id, enabled: true })
      await waitFor(() =>
        expect((screen.getByLabelText('Server URL') as HTMLInputElement).disabled).toBe(false)
      )

      const saveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
      const testBtn = screen.getByRole('button', { name: 'Test' }) as HTMLButtonElement
      const urlInput = screen.getByLabelText('Server URL')
      await user.type(urlInput, 'ftp://bad')
      expect(screen.getByText(/Use http:\/\/ or https:\/\//)).toBeTruthy()
      expect(testBtn.disabled).toBe(true)
      expect(saveBtn.disabled).toBe(true)

      await user.clear(urlInput)
      await user.type(urlInput, `http://localhost:${svc.port}/`)

      const secret = `${svc.id}-secret-token-999`
      await user.type(screen.getByLabelText('API key'), secret)
      expect(testBtn.disabled).toBe(false)
      expect(saveBtn.disabled).toBe(true)
      expect(foldersMock).not.toHaveBeenCalled()

      await user.click(testBtn)
      expect(testMock).toHaveBeenCalledWith({
        url: `http://localhost:${svc.port}`,
        apiKey: secret
      })
      expect(await screen.findByText(`Connected · ${svc.name} ${svc.version}`)).toBeTruthy()
      expect(foldersMock).toHaveBeenCalledWith({
        url: `http://localhost:${svc.port}`,
        apiKey: secret
      })
      expect(await screen.findByText(svc.rootPath)).toBeTruthy()
      expect(saveBtn.disabled).toBe(false)

      await user.click(saveBtn)
      expect(res.set).toHaveBeenLastCalledWith({
        id: svc.id,
        url: `http://localhost:${svc.port}`,
        apiKey: secret
      })
      expect(await screen.findByText('Key saved')).toBeTruthy()
      expect(saveBtn.disabled).toBe(true)
      expect(document.body.innerHTML).not.toContain(secret)

      await user.click(screen.getByRole('button', { name: 'Replace key' }))
      await user.type(screen.getByLabelText('API key'), 'another-key')
      expect(saveBtn.disabled).toBe(true)
      expect(screen.queryByText(svc.rootPath)).toBeNull()
      await user.click(screen.getByRole('button', { name: 'Cancel' }))
      expect(screen.getByText('Key saved')).toBeTruthy()

      await user.click(screen.getByRole('button', { name: 'Remove key' }))
      expect(res.clearKey).toHaveBeenCalledWith(svc.id)
      expect(await screen.findByLabelText('API key')).toBeTruthy()
      expect(screen.getByText('Save an API key to test the connection.')).toBeTruthy()
    })

    it(`${svc.name}: rejects old versions without API v3 with a readable error in en and pt-BR`, async () => {
      const user = userEvent.setup()
      const { set } = setupIntegrations({
        initialById: {
          [svc.id]: { enabled: true, url: `http://localhost:${svc.port}`, hasKey: true }
        },
        ...(svc.id === 'sonarr'
          ? { sonarrTestResult: { code: svc.unsupportedCode, message: 'old version' } }
          : { radarrTestResult: { code: svc.unsupportedCode, message: 'old version' } })
      })
      await openArrTab(user, svc.name)

      const urlInput = await screen.findByLabelText('Server URL')
      await user.clear(urlInput)
      await user.type(urlInput, `http://legacy:${svc.port}`)

      const saveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
      await user.click(screen.getByRole('button', { name: 'Test' }))
      expect(await screen.findByText(svc.unsupportedEn)).toBeTruthy()
      expect(saveBtn.disabled).toBe(true)
      expect(set).not.toHaveBeenCalled()

      await i18n.changeLanguage('pt-BR')
      expect(screen.getByText(svc.unsupportedPt)).toBeTruthy()
    })

    it(`${svc.name}: maps ${svc.name} → BakaSub paths, validates both directions, and clears cached root folders on URL change`, async () => {
      const user = userEvent.setup()
      const { set } = setupIntegrations({
        initialById: {
          [svc.id]: { enabled: true, url: `http://localhost:${svc.port}`, hasKey: true }
        }
      })
      await openArrTab(user, svc.name)

      expect(await screen.findByText(svc.rootPath)).toBeTruthy()
      await waitFor(() =>
        expect(screen.getByRole('tab', { name: `${svc.name} (connected)` })).toBeTruthy()
      )

      const saveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
      expect(saveBtn.disabled).toBe(true)

      await user.click(screen.getByRole('button', { name: 'Add mapping' }))
      const from1 = screen.getByLabelText(`In ${svc.name} 1`)
      const to1 = screen.getByLabelText('In BakaSub 1')

      // Check pt-BR column order as well (No Sonarr/Radarr → No BakaSub)
      await i18n.changeLanguage('pt-BR')
      expect(screen.getByLabelText(`No ${svc.name} 1`)).toBe(from1)
      expect(screen.getByLabelText('No BakaSub 1')).toBe(to1)
      await i18n.changeLanguage('en')

      await user.type(from1, 'relative/remote')
      await user.type(to1, svc.mappedTo)
      await user.click(saveBtn)
      expect(screen.getByText(`Use an absolute folder path in ${svc.name}.`)).toBeTruthy()
      expect(set).not.toHaveBeenCalled()

      await user.clear(from1)
      await user.type(from1, svc.rootPath)
      await user.clear(to1)
      await user.type(to1, 'relative/local')
      await user.click(saveBtn)
      expect(screen.getByText('Use an absolute folder path in BakaSub.')).toBeTruthy()
      expect(set).not.toHaveBeenCalled()

      await user.clear(to1)
      await user.type(to1, svc.mappedTo)
      await user.click(saveBtn)
      expect(set).toHaveBeenCalledWith({
        id: svc.id,
        pathMappings: [{ from: svc.rootPath, to: svc.mappedTo }]
      })
      await waitFor(() => expect(saveBtn.disabled).toBe(true))

      await user.click(screen.getByRole('button', { name: 'Remove mapping 1' }))
      expect(await screen.findByText('No mappings. Paths are sent as they are.')).toBeTruthy()
      await user.click(saveBtn)
      expect(set).toHaveBeenLastCalledWith({ id: svc.id, pathMappings: [] })
      await waitFor(() => expect(saveBtn.disabled).toBe(true))

      // If root folders fail (unreachable), mapping edits require Test before Save
      cleanup()
      setupIntegrations({
        initialById: {
          [svc.id]: { enabled: true, url: `http://localhost:${svc.port}`, hasKey: true }
        },
        ...(svc.id === 'sonarr'
          ? { sonarrFolders: { code: svc.unreachableCode, message: 'down' } }
          : { radarrFolders: { code: svc.unreachableCode, message: 'down' } })
      })
      await openArrTab(user, svc.name)
      expect(await screen.findByText(svc.unreachableEn)).toBeTruthy()
      await user.click(screen.getByRole('button', { name: 'Add mapping' }))
      await user.type(screen.getByLabelText(`In ${svc.name} 1`), svc.rootPath)
      await user.type(screen.getByLabelText('In BakaSub 1'), svc.mappedTo)
      const offlineSaveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
      expect(offlineSaveBtn.disabled).toBe(true)
      expect(screen.getByText('Test the connection to enable saving.')).toBeTruthy()

      await user.click(screen.getByRole('button', { name: 'Test' }))
      await waitFor(() => expect(offlineSaveBtn.disabled).toBe(false))
    })

    it(`${svc.name}: renders root folders next to mounted server volumes in web mode and updates last rescan live`, async () => {
      const user = userEvent.setup()
      markWebApp()
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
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
                  entries: [{ name: 'media', path: svc.mappedTo, kind: 'folder' }]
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
      )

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
          get: async (id: IntegrationId) =>
            ok(
              id === svc.id
                ? {
                    enabled: true,
                    url: `http://${svc.id}:${svc.port}`,
                    pathMappings: [],
                    hasKey: true
                  }
                : emptyIntegration()
            ),
          sonarrTest: async () => ok({ appName: 'Sonarr', version: '4.0.9.2244' }),
          sonarrFolders: async () =>
            ok([{ id: 1, path: '/tv', accessible: true, freeSpace: 500_000 }]),
          sonarrTags: async () => ok([]),
          radarrTest: async () => ok({ appName: 'Radarr', version: '5.14.0.9383' }),
          radarrFolders: async () =>
            ok([{ id: 1, path: '/movies', accessible: true, freeSpace: 900_000 }]),
          radarrTags: async () => ok([]),
          lastAttempt: async () => ok(null)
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
      await openArrTab(user, svc.name)

      expect(await screen.findByText(`${svc.name} root folders`)).toBeTruthy()
      expect(await screen.findByText('Server folders')).toBeTruthy()
      expect(await screen.findByText(svc.rootPath)).toBeTruthy()
      expect(await screen.findByText(svc.mappedTo)).toBeTruthy()
      expect(await screen.findByText(svc.neverText)).toBeTruthy()

      fake.emit('integrations:attempt', {
        id: svc.id,
        attempt: { at: new Date().toISOString(), ok: true, count: 2 }
      })
      expect(await screen.findByText(svc.sentMatch)).toBeTruthy()
    })

    it(`${svc.name}: configures default target language from favorites and tag override rules under a switch`, async () => {
      const user = userEvent.setup()
      const tags =
        svc.id === 'sonarr'
          ? [
              { id: 1, label: 'anime' },
              { id: 2, label: 'documentary' }
            ]
          : [
              { id: 1, label: 'kids' },
              { id: 2, label: 'classic' }
            ]
      const { set } = setupIntegrations({
        initialById: {
          [svc.id]: { enabled: true, url: `http://localhost:${svc.port}`, hasKey: true }
        },
        ...(svc.id === 'sonarr' ? { sonarrTags: tags } : { radarrTags: tags }),
        settings: {
          'translation.targetLangs': ['pt-BR', 'en'],
          'translation.defaultTargetLang': 'pt-BR'
        }
      })
      await openArrTab(user, svc.name)

      // Wait until connected so Save enables on language/tag edits without re-testing
      expect(await screen.findByText(svc.rootPath)).toBeTruthy()

      const defaultLangSelect = screen.getByRole('combobox', { name: 'Default target language' })
      expect(within(defaultLangSelect).getByText(/BakaSub default/)).toBeTruthy()

      // Only favorite target languages (pt-BR, en) are offered alongside BakaSub default
      await user.click(defaultLangSelect)
      const options = await screen.findAllByRole('option')
      expect(options.map((o) => o.textContent)).toEqual([
        'BakaSub default (Brazilian Portuguese)',
        'Brazilian Portuguese',
        'English'
      ])
      await user.click(screen.getByRole('option', { name: 'English' }))

      // Tag override switch starts off and hides rule controls
      const tagSwitch = screen.getByRole('switch', { name: 'Override by tag' })
      expect(tagSwitch.getAttribute('aria-checked')).toBe('false')
      expect(screen.queryByRole('button', { name: 'Add rule' })).toBeNull()

      // Turning on the switch reveals tag rules; adding an empty rule and saving validates incomplete row
      await user.click(tagSwitch)
      const addRuleBtn = await screen.findByRole('button', { name: 'Add rule' })
      await user.click(addRuleBtn)

      await user.click(screen.getByRole('combobox', { name: 'Tag 1' }))
      await user.click(await screen.findByRole('option', { name: tags[0].label }))

      const saveBtn = screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement
      expect(saveBtn.disabled).toBe(false)
      await user.click(saveBtn)
      expect(screen.getByText('Choose both a tag and a language.')).toBeTruthy()
      expect(set).not.toHaveBeenCalled()

      // Selecting a favorite language on the rule lets Save persist defaultTargetLang + tag rules together
      await user.click(screen.getByRole('combobox', { name: 'Target language 1' }))
      const langOptions = await screen.findAllByRole('option')
      expect(langOptions.map((o) => o.textContent)).toEqual(['Brazilian Portuguese', 'English'])
      await user.click(screen.getByRole('option', { name: 'Brazilian Portuguese' }))

      // Duplicate tag check
      await user.click(addRuleBtn)
      await user.click(screen.getByRole('combobox', { name: 'Tag 2' }))
      await user.click(await screen.findByRole('option', { name: tags[0].label }))
      await user.click(screen.getByRole('combobox', { name: 'Target language 2' }))
      await user.click(await screen.findByRole('option', { name: 'English' }))
      await user.click(saveBtn)
      expect(screen.getByText('This tag already has a rule.')).toBeTruthy()
      expect(set).not.toHaveBeenCalled()

      // Remove duplicate row and save
      await user.click(screen.getByRole('button', { name: 'Remove rule 2' }))
      await user.click(saveBtn)

      expect(set).toHaveBeenCalledWith({
        id: svc.id,
        defaultTargetLang: 'en',
        tagTargetLangsEnabled: true,
        tagTargetLangs: [{ tagId: tags[0].id, tagLabel: tags[0].label, targetLang: 'pt-BR' }]
      })
      await waitFor(() => expect(saveBtn.disabled).toBe(true))

      // Verify pt-BR copy renders cleanly
      await i18n.changeLanguage('pt-BR')
      expect(screen.getByText('Idiomas de destino')).toBeTruthy()
      expect(screen.getByText('Idioma de destino padrão')).toBeTruthy()
      expect(screen.getByText('Sobrescrever por tag')).toBeTruthy()
      expect(screen.getByRole('button', { name: 'Adicionar regra' })).toBeTruthy()
    })

    it(`${svc.name}: flags saved languages removed from favorites and allows discarding edits`, async () => {
      const user = userEvent.setup()
      const { set } = setupIntegrations({
        initialById: {
          [svc.id]: {
            enabled: true,
            url: `http://localhost:${svc.port}`,
            hasKey: true,
            defaultTargetLang: 'fr',
            tagTargetLangsEnabled: true,
            tagTargetLangs: [{ tagId: 1, tagLabel: 'anime', targetLang: 'ja' }]
          }
        },
        ...(svc.id === 'sonarr'
          ? { sonarrTags: [{ id: 1, label: 'anime' }] }
          : { radarrTags: [{ id: 1, label: 'anime' }] }),
        settings: {
          'translation.targetLangs': ['pt-BR'],
          'translation.defaultTargetLang': 'pt-BR'
        }
      })
      await openArrTab(user, svc.name)
      expect(await screen.findByText(svc.rootPath)).toBeTruthy()

      // Saved languages removed from favorites are flagged immediately
      expect(
        screen.getByText('Choose a language from your favorites or use the BakaSub default.')
      ).toBeTruthy()
      expect(screen.getByText('This language is no longer in your favorites.')).toBeTruthy()

      // Editing default target language to another favorite, then discarding restores saved value
      await user.click(screen.getByRole('combobox', { name: 'Default target language' }))
      await user.click(await screen.findByRole('option', { name: 'Brazilian Portuguese' }))
      await user.click(screen.getByRole('button', { name: 'Discard changes' }))
      expect(
        within(screen.getByRole('combobox', { name: 'Default target language' })).getByText(
          'French (not in favorites)'
        )
      ).toBeTruthy()

      // Editing tag rules while a stale non-favorite rule remains blocks Save until fixed
      await user.click(screen.getByRole('button', { name: 'Add rule' }))
      await user.click(screen.getByRole('combobox', { name: 'Tag 2' }))
      await user.click(await screen.findByRole('option', { name: 'anime' }))
      await user.click(screen.getByRole('combobox', { name: 'Target language 2' }))
      await user.click(await screen.findByRole('option', { name: 'Brazilian Portuguese' }))
      await user.click(screen.getByRole('button', { name: 'Save' }))
      expect(screen.getByText('This language is no longer in your favorites.')).toBeTruthy()
      expect(set).not.toHaveBeenCalled()
    })
  }
})
