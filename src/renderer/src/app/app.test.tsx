// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it } from 'vitest'
import type { IntegrationId, IntegrationState, Job, SidecarReport } from '@shared/ipc-contract'
import { onboardedSettings } from '@renderer/test/fixtures'
import { installFakeApi, ok, type FakeApi } from '@renderer/test/fake-api'
import { App } from './app'
import { createAppRouter } from './router'

const job = (id: string, status: Job['status'], over: Partial<Job> = {}): Job => ({
  id,
  kind: 'pipeline',
  batchId: null,
  status,
  step: null,
  source: `${id}.mkv`,
  progress: { step: null },
  result: null,
  error: null,
  attempt: 1,
  createdAt: '2026-11-19T10:00:00.000Z',
  updatedAt: '2026-11-19T10:00:00.000Z',
  startedAt: null,
  finishedAt: null,
  ...over
})

const report = (ready: boolean): SidecarReport => ({
  checkedAt: '',
  manifestUpdatedAt: '',
  offline: false,
  installDir: '',
  tools: [],
  ready
})

const integration = (enabled: boolean): IntegrationState => ({
  enabled,
  url: enabled ? 'http://localhost:8989' : '',
  pathMappings: [],
  hasKey: enabled
})

function setup(
  path = '/',
  jobs: Job[] = [],
  enabledIntegrations: Partial<Record<IntegrationId, boolean>> = {},
  opts: { integrationsFeatureEnabled?: boolean } = {}
): { fake: FakeApi; router: ReturnType<typeof createAppRouter> } {
  const fake = installFakeApi({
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
          integrationsEnabled: opts.integrationsFeatureEnabled ?? false
        })
    },
    jobs: { list: () => ok(jobs) },
    sidecars: { check: () => ok(report(true)) },
    settings: {
      apiKeyStatus: () => ok({ present: true, protection: 'os' as const }),
      get: () => ok(onboardedSettings)
    },
    integrations: {
      get: (id) => ok(integration(Boolean(enabledIntegrations[id])))
    }
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: [path] })
  })
  render(<App queryClient={queryClient} router={router} />)
  return { fake, router }
}

afterEach(cleanup)

describe('App shell', () => {
  it('opens on Translate, inside the sidebar layout', async () => {
    setup('/')
    expect(await screen.findByRole('button', { name: 'Select several files' })).toBeTruthy()
    const nav = screen.getByRole('navigation', { name: 'Navigation' })
    expect(within(nav).getByRole('link', { name: 'Translate' }).getAttribute('aria-current')).toBe(
      'page'
    )
  })

  it('the queue scrolls inside its panes: no reserved scrollbar gutter on the right', async () => {
    setup('/queue')
    const main = await screen.findByRole('main')
    expect(main.className).not.toContain('scrollbar-gutter')
    cleanup()
    setup('/settings')
    expect((await screen.findByRole('main')).className).toContain('[scrollbar-gutter:stable]')
  })

  it('sidebar navigation switches the page', async () => {
    setup('/translate')
    await userEvent.click(await screen.findByRole('link', { name: 'Models' }))
    expect(await screen.findByRole('heading', { name: 'Models' })).toBeTruthy()
  })

  it('status bar shows running and awaiting jobs, not the queued ones', async () => {
    setup('/translate', [
      job('a', 'running'),
      job('b', 'queued'),
      job('c', 'queued'),
      job('d', 'awaiting-confirmation'),
      job('e', 'completed')
    ])
    const bar = await screen.findByRole('contentinfo')
    expect(await within(bar).findByText(/1 running/)).toBeTruthy()
    expect(within(bar).getByText(/1 needs confirmation/)).toBeTruthy()
    expect(within(bar).queryByText(/queued/)).toBeNull()
  })

  it('sidebar: Translate, Queue, Extract, Mux, Presets, Models, Settings; no Languages or Logs', async () => {
    setup('/translate')
    await screen.findByRole('button', { name: 'Select several files' })
    const nav = screen.getByRole('navigation', { name: 'Navigation' })
    expect(
      within(nav)
        .getAllByRole('link')
        .map((l) => l.textContent?.trim())
    ).toEqual(['Translate', 'Queue', 'Extract', 'Mux', 'Presets', 'Models', 'Settings'])
  })

  it('queue badge counts only what needs the user', async () => {
    setup('/translate', [
      job('a', 'running'),
      job('b', 'queued'),
      job('d', 'awaiting-confirmation'),
      job('e', 'failed'),
      job('f', 'completed')
    ])
    const nav = await screen.findByRole('navigation', { name: 'Navigation' })
    const link = await within(nav).findByRole('link', { name: /Queue/ })
    const badge = await within(link).findByText('2')
    expect(badge.getAttribute('aria-label')).toBe('2 need you')
  })

  it('queue badge is absent while only busy jobs exist', async () => {
    setup('/translate', [job('a', 'running'), job('b', 'queued')])
    const bar = await screen.findByRole('contentinfo')
    await within(bar).findByText(/1 running/)
    const nav = screen.getByRole('navigation', { name: 'Navigation' })
    const link = within(nav).getByRole('link', { name: /Queue/ })
    expect(link.textContent).toBe('Queue')
  })

  it('the old /languages link lands on Settings → Translation', async () => {
    setup('/languages')
    const tab = await screen.findByRole('tab', { name: 'Translation' })
    expect(tab.getAttribute('aria-selected')).toBe('true')
  })

  it('Logs has no sidebar entry but still opens, from Settings → About', async () => {
    setup('/settings?tab=about')
    await userEvent.click(await screen.findByRole('link', { name: /logs/i }))
    expect(await screen.findByRole('heading', { name: 'Logs' })).toBeTruthy()
  })

  it('jobs:progress events update the status bar without refetching', async () => {
    const { fake } = setup('/translate', [job('a', 'awaiting-confirmation')])
    const bar = await screen.findByRole('contentinfo')
    expect(await within(bar).findByText(/1 needs confirmation/)).toBeTruthy()
    fake.emit('jobs:progress', { id: 'a', status: 'running', progress: { step: 'probe' } })
    expect(await within(bar).findByText(/1 running/)).toBeTruthy()
  })

  it('sidebar shows Series and Movies under Library only when each integration and the desktop flag are enabled', async () => {
    setup('/translate', [], { sonarr: true, radarr: false }, { integrationsFeatureEnabled: true })
    await screen.findByRole('button', { name: 'Select several files' })
    const nav = screen.getByRole('navigation', { name: 'Navigation' })
    await within(nav).findByRole('link', { name: 'Series' })
    expect(
      within(nav)
        .getAllByRole('link')
        .map((l) => l.textContent?.trim())
    ).toEqual(['Translate', 'Series', 'Queue', 'Extract', 'Mux', 'Presets', 'Models', 'Settings'])

    cleanup()
    setup('/translate', [], { sonarr: true, radarr: true }, { integrationsFeatureEnabled: true })
    await screen.findByRole('button', { name: 'Select several files' })
    const navBoth = screen.getByRole('navigation', { name: 'Navigation' })
    await within(navBoth).findByRole('link', { name: 'Movies' })
    expect(within(navBoth).getByText('Library')).toBeTruthy()
    expect(
      within(navBoth)
        .getAllByRole('link')
        .map((l) => l.textContent?.trim())
    ).toEqual([
      'Translate',
      'Series',
      'Movies',
      'Queue',
      'Extract',
      'Mux',
      'Presets',
      'Models',
      'Settings'
    ])
  })

  it('hides Library entries and redirects /series and /movies to /translate when desktop integrations are disabled', async () => {
    const { router } = setup('/series', [], { sonarr: true, radarr: true })
    expect(await screen.findByRole('button', { name: 'Select several files' })).toBeTruthy()
    await waitFor(() => expect(router.state.location.pathname).toBe('/translate'))
    const nav = screen.getByRole('navigation', { name: 'Navigation' })
    expect(within(nav).queryByRole('link', { name: 'Series' })).toBeNull()
    expect(within(nav).queryByRole('link', { name: 'Movies' })).toBeNull()
    expect(within(nav).queryByText('Library')).toBeNull()

    cleanup()
    const moviesVisit = setup('/movies/108', [], { sonarr: true, radarr: true })
    expect(await screen.findByRole('button', { name: 'Select several files' })).toBeTruthy()
    await waitFor(() => expect(moviesVisit.router.state.location.pathname).toBe('/translate'))
  })

  it('mobile header shows page title, quick shortcut and attention indicator, and opens the drawer', async () => {
    const { router } = setup('/translate', [job('a', 'awaiting-confirmation')])
    const header = await screen.findByRole('banner')
    expect(within(header).getByText('Translate')).toBeTruthy()
    const menuBtn = within(header).getByRole('button', { name: /Open menu/ })
    expect(await within(menuBtn).findByText('1 needs you')).toBeTruthy()

    // On /translate, quick shortcut goes to Queue with the attention count.
    const queueShortcut = within(header).getByRole('link', { name: /Queue/ })
    await userEvent.click(queueShortcut)
    await waitFor(() => expect(router.state.location.pathname).toBe('/queue'))

    // On /queue, quick shortcut switches to Translate.
    expect(within(header).getByText('Queue')).toBeTruthy()
    expect(within(header).getByRole('link', { name: 'Translate' })).toBeTruthy()

    // Open drawer, navigate via a link inside it, and verify it closes automatically.
    await userEvent.click(within(header).getByRole('button', { name: /Open menu/ }))
    const drawer = await screen.findByRole('dialog')
    expect(drawer.className).toContain('w-[min(17rem,85vw)]')
    expect(drawer.className).toContain('h-dvh')
    await userEvent.click(within(drawer).getByRole('link', { name: 'Presets' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(router.state.location.pathname).toBe('/presets')

    // Opening again and pressing Escape closes the drawer.
    await userEvent.click(within(header).getByRole('button', { name: /Open menu/ }))
    expect(await screen.findByRole('dialog')).toBeTruthy()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})
