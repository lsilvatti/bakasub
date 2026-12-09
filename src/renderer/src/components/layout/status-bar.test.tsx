// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { AppInfo, Job, SidecarReport, SidecarToolStatus } from '@shared/ipc-contract'
import { App } from '@renderer/app/app'
import { createAppRouter } from '@renderer/app/router'
import { installFakeApi, ok } from '@renderer/test/fake-api'
import { onboardedSettings } from '@renderer/test/fixtures'
import { apiKeyStatusQuery } from '@renderer/data/settings'
import { streamStatus } from '@renderer/web/stream-status'

const now = (): string => new Date().toISOString()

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
  createdAt: now(),
  updatedAt: now(),
  startedAt: null,
  finishedAt: null,
  ...over
})

const tool = (name: string, installedVersion: string | null, ok = true): SidecarToolStatus => ({
  name,
  required: true,
  requiredVersion: '1',
  installedVersion,
  source: installedVersion ? 'system' : null,
  state: ok ? 'ok' : 'missing',
  path: null,
  lost: null
})

const report = (tools: SidecarToolStatus[], ready: boolean): SidecarReport => ({
  checkedAt: '',
  manifestUpdatedAt: '',
  offline: false,
  installDir: '',
  tools,
  ready
})

const appInfo: AppInfo = {
  name: 'BakaSub',
  version: '1.1.0',
  isDev: false,
  platform: 'linux',
  arch: 'x64',
  electron: '40.0.0',
  userDataPath: ''
}

interface Opts {
  jobs?: Job[]
  listJobs?: () => ReturnType<typeof ok<Job[]>>
  tools?: SidecarReport
  tmdb?: boolean
}

function setup(opts: Opts = {}): { router: ReturnType<typeof createAppRouter>; qc: QueryClient } {
  installFakeApi({
    app: { getInfo: () => ok(appInfo) },
    jobs: { list: opts.listJobs ?? (() => ok(opts.jobs ?? [])) },
    sidecars: {
      check: () => ok(opts.tools ?? report([tool('mkvmerge', '88.0'), tool('ffmpeg', '7.1')], true))
    },
    settings: {
      get: () => ok(onboardedSettings),
      apiKeyStatus: () => ok({ present: true, protection: 'os' as const }),
      tmdbKeyStatus: () => ok({ present: opts.tmdb ?? true })
    }
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: ['/translate'] })
  })
  render(<App queryClient={queryClient} router={router} />)
  return { router, qc: queryClient }
}

const statusBar = (): Promise<HTMLElement> => screen.findByRole('contentinfo')

afterEach(() => {
  cleanup()
  streamStatus.set('idle')
})

describe('status bar', () => {
  it('says when the web UI is reconnecting to the server, and stops once it is back', async () => {
    setup()
    await within(await statusBar()).findByText(`v${appInfo.version}`)
    expect(within(await statusBar()).queryByText('Reconnecting to the server…')).toBeNull()
    act(() => streamStatus.set('reconnecting'))
    expect(within(await statusBar()).getByRole('status').textContent).toBe(
      'Reconnecting to the server…'
    )
    act(() => streamStatus.set('connected'))
    expect(within(await statusBar()).queryByText('Reconnecting to the server…')).toBeNull()
  })

  it('reads the queue again when the event stream comes back', async () => {
    const listJobs = vi.fn(() => ok<Job[]>([]))
    setup({ listJobs })
    await within(await statusBar()).findByText(`v${appInfo.version}`)
    await waitFor(() => expect(listJobs).toHaveBeenCalled())
    const before = listJobs.mock.calls.length
    act(() => streamStatus.resynced())
    await waitFor(() => expect(listJobs.mock.calls.length).toBeGreaterThan(before))
  })

  it('stays silent when nothing needs the person: only the version', async () => {
    setup()
    await within(await statusBar()).findByText(`v${appInfo.version}`)
    expect(
      within(await statusBar()).queryByText(/running|need confirmation|Video tools|API key|TMDB/)
    ).toBeNull()
    expect(within(await statusBar()).queryByRole('progressbar')).toBeNull()
  })

  it('shows running tasks, the awaiting confirmations and the session cost', async () => {
    setup({
      jobs: [
        job('a', 'running'),
        job('b', 'queued'),
        job('c', 'awaiting-confirmation'),
        job('d', 'awaiting-confirmation'),
        job('e', 'completed', { progress: { step: null, cost: 0.05 } })
      ]
    })
    expect(await within(await statusBar()).findByText('1 running')).toBeTruthy()
    expect(within(await statusBar()).getByText(/2 need confirmation/)).toBeTruthy()
    expect(within(await statusBar()).getByText('US$ 0.050 this session')).toBeTruthy()
    expect(within(await statusBar()).queryByText(/queued/)).toBeNull()
  })

  it('the awaiting count links to the queue', async () => {
    const { router } = setup({ jobs: [job('a', 'awaiting-confirmation')] })
    await userEvent.click(
      await within(await statusBar()).findByRole('link', { name: /confirmation/ })
    )
    expect(router.state.location.pathname).toBe('/queue')
  })

  it('missing video tools show a warning that opens Settings → Advanced', async () => {
    const { router } = setup({
      tools: report([tool('mkvmerge', null, false), tool('ffmpeg', null, false)], false)
    })
    await userEvent.click(
      await within(await statusBar()).findByRole('link', { name: 'Video tools missing' })
    )
    expect(router.state.location.search).toEqual({ tab: 'advanced' })
  })

  it('a missing API key shows a warning that opens Settings → Keys', async () => {
    const { qc } = setup()
    // The router sends a person without a key to /welcome, so the key goes missing after the
    // shell has loaded (a key removed in another screen).
    await statusBar()
    qc.setQueryData(apiKeyStatusQuery.queryKey, { present: false, protection: 'os' as const })
    // Clicking would hit the onboarding gate now (no key), so check the target instead.
    const link = await within(await statusBar()).findByRole('link', { name: 'No API key' })
    expect(link.getAttribute('href')).toBe('/settings?tab=keys')
  })

  it('a missing TMDB key is shown muted and opens Settings → Keys', async () => {
    const { router } = setup({ tmdb: false })
    const link = await within(await statusBar()).findByRole('link', { name: 'TMDB off' })
    expect(link.className).not.toContain('text-warning')
    await userEvent.click(link)
    expect(router.state.location.search).toEqual({ tab: 'keys' })
  })

  it('the version tooltip lists the installed tool versions', async () => {
    setup({
      tools: report([tool('mkvmerge', '88.0'), tool('ffmpeg', null, false)], true)
    })
    await userEvent.hover(
      await within(await statusBar()).findByRole('link', { name: `v${appInfo.version}` })
    )
    const tip = await screen.findByRole('tooltip')
    expect(within(tip).getByText('88.0')).toBeTruthy()
    expect(within(tip).getByText('—')).toBeTruthy()
  })

  it('shows compact progress percentage and touch-accessible tool versions popover', async () => {
    const { router } = setup({
      jobs: [
        job('a', 'running', {
          progress: { step: 'translate', translation: { done: 3, total: 6, cached: 0 } }
        })
      ],
      tools: report([tool('mkvmerge', '88.0'), tool('ffmpeg', null, false)], true)
    })
    const bar = await statusBar()
    expect(await within(bar).findByText('1 running')).toBeTruthy()
    expect(within(bar).getByText('50%')).toBeTruthy()

    await userEvent.click(within(bar).getByRole('button', { name: 'Video tools' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByText('88.0')).toBeTruthy()
    expect(within(dialog).getByText('—')).toBeTruthy()

    await userEvent.click(within(dialog).getByRole('link', { name: /Settings/ }))
    expect(router.state.location.search).toEqual({ tab: 'about' })
  })
})
