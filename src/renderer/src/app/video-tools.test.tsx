// @vitest-environment jsdom
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { QueryClient } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { act } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Job, PublicSettings, SidecarReport, SidecarToolStatus } from '@shared/ipc-contract'
import { i18n } from '@renderer/i18n'
import { answerToolDownload } from '@renderer/test/tool-download'
import { installFakeApi, ok, type FakeApi } from '@renderer/test/fake-api'
import { App } from './app'
import { createAppRouter } from './router'

/** Fixture only: selectors read it, so bumping the app version never touches this file. */
const APP_VERSION = '1.1.0'

const settings = {
  'ui.language': 'en',
  'translation.defaultModel': 'a/b',
  'translation.defaultTargetLang': 'pt-BR',
  'models.favorites': ['a/b'],
  'languages.favorites': ['pt-BR']
} as unknown as PublicSettings

const tool = (name: string, over: Partial<SidecarToolStatus> = {}): SidecarToolStatus => ({
  name,
  required: name !== 'ffmpeg',
  requiredVersion: name === 'ffmpeg' ? '9.0.2' : '103.0',
  installedVersion: name === 'ffmpeg' ? '9.1' : '103.0',
  source: 'system',
  state: 'ok',
  path: `/usr/bin/${name}`,
  lost: null,
  ...over
})

const absent = (name: string, over: Partial<SidecarToolStatus> = {}): SidecarToolStatus =>
  tool(name, { state: 'missing', source: null, path: null, installedVersion: null, ...over })

const report = (tools: SidecarToolStatus[]): SidecarReport => ({
  checkedAt: '',
  manifestUpdatedAt: '',
  offline: false,
  installDir: '/data/bin',
  tools,
  ready: tools.every((t) => !t.required || t.state === 'ok')
})

const allSystem = report([tool('ffmpeg'), tool('mkvextract'), tool('mkvmerge')])
const mixed = report([
  absent('ffmpeg'),
  tool('mkvextract', { source: 'downloaded', path: '/data/bin/archives/x/mkvextract' }),
  tool('mkvmerge')
])
const missingMerge = report([absent('ffmpeg'), tool('mkvextract'), absent('mkvmerge')])
const lost = report([
  absent('ffmpeg'),
  tool('mkvextract'),
  absent('mkvmerge', {
    lost: {
      reason: 'not-found',
      source: 'system',
      path: '/usr/bin/mkvmerge',
      foundVersion: null,
      minimumVersion: null
    }
  })
])

function setup(
  path: string,
  initial: SidecarReport,
  o: { jobs?: Job[]; onboarded?: boolean; language?: 'en' | 'pt-BR' } = {}
): FakeApi & {
  install: ReturnType<typeof vi.fn>
  set(next: SidecarReport): void
} {
  let current = initial
  const install = vi.fn(() => ok({ outcome: 'declined' as const }))
  const fake = installFakeApi({
    app: {
      onboardingFinished: () => ok({ acknowledged: true as const }),
      getInfo: () =>
        ok({
          name: 'BakaSub',
          version: APP_VERSION,
          isDev: false,
          platform: 'linux' as const,
          arch: 'x64',
          electron: '40.0.0',
          userDataPath: ''
        })
    },
    jobs: { list: () => ok(o.jobs ?? []), get: (id) => ok(o.jobs!.find((j) => j.id === id)!) },
    sidecars: { check: () => ok(current), install },
    presets: { list: () => ok([]) },
    settings: {
      apiKeyStatus: () => ok({ present: o.onboarded !== false, protection: 'os' as const }),
      tmdbKeyStatus: () => ok({ present: false }),
      get: () => ok({ ...settings, 'ui.language': o.language ?? 'en' })
    }
  })
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 30_000 } }
  })
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: [path] })
  })
  render(<App queryClient={queryClient} router={router} />)
  return { ...fake, install, set: (next) => (current = next) }
}

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

describe('Settings → Advanced → Video tools', () => {
  it('says where each tool comes from, with the path of the system ones and the version', async () => {
    setup('/settings?tab=advanced', mixed)
    const row = async (name: string): Promise<HTMLElement> =>
      (await screen.findByText(name, { selector: 'li span' })).closest('li')!
    const merge = await row('mkvmerge')
    expect(within(merge).getByText('103.0')).toBeTruthy()
    expect(within(merge).getByText(/From your system/)).toBeTruthy()
    expect(within(merge).getByText('/usr/bin/mkvmerge')).toBeTruthy()
    const extract = await row('mkvextract')
    expect(within(extract).getByText('Downloaded by BakaSub')).toBeTruthy()
    expect(within(extract).queryByText(/archives/)).toBeNull()
    const ffmpeg = await row('ffmpeg')
    expect(within(ffmpeg).getByText('Optional')).toBeTruthy()
    // No version for a tool that is not there and will not be downloaded.
    expect(within(ffmpeg).queryByText('9.0.2')).toBeNull()
    // ffmpeg missing blocks nothing and is not downloaded.
    expect(screen.getByText('The tools BakaSub needs for videos are ready.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Install tools' })).toBeNull()
  })

  it('in Portuguese', async () => {
    setup('/settings?tab=advanced', mixed, { language: 'pt-BR' })
    expect(await screen.findByText('Baixada pelo BakaSub')).toBeTruthy()
    expect(screen.getByText(/^Do sistema/)).toBeTruthy()
  })

  it('installs only the required tools that are missing', async () => {
    const { install } = setup(
      '/settings?tab=advanced',
      report([absent('ffmpeg'), tool('mkvextract'), absent('mkvmerge')])
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Install tools' }))
    expect(install).not.toHaveBeenCalled()
    await answerToolDownload()
    expect(install).toHaveBeenCalledWith(['mkvmerge'])
  })

  it('offers ffmpeg in the confirmation, off by default, with what it is for', async () => {
    const { install } = setup('/settings?tab=advanced', missingMerge)
    await userEvent.click(await screen.findByRole('button', { name: 'Install tools' }))
    const dialog = await screen.findByRole('dialog', { name: 'Download video tools?' })
    const box = within(dialog).getByRole('checkbox', { name: 'Include ffmpeg' })
    expect(box.getAttribute('aria-checked')).toBe('false')
    expect(
      within(dialog).getByText('Only needed to extract subtitles from MP4 videos.')
    ).toBeTruthy()
    // Its row shows only once it is included.
    expect(dialog.textContent).not.toContain('ffmpeg.martin-riedl.de')
    await answerToolDownload()
    expect(install).toHaveBeenCalledWith(['mkvmerge'])
  })

  it('downloads ffmpeg too when it is included in the confirmation', async () => {
    const { install } = setup('/settings?tab=advanced', missingMerge)
    await userEvent.click(await screen.findByRole('button', { name: 'Install tools' }))
    const dialog = await screen.findByRole('dialog', { name: 'Download video tools?' })
    await userEvent.click(within(dialog).getByRole('checkbox', { name: 'Include ffmpeg' }))
    expect(dialog.textContent).toContain('ffmpeg.martin-riedl.de')
    await answerToolDownload()
    expect(install).toHaveBeenCalledWith(['mkvmerge', 'ffmpeg'])
  })

  it('does not offer ffmpeg when it has no download for this system', async () => {
    setup(
      '/settings?tab=advanced',
      report([absent('ffmpeg', { state: 'unsupported' }), tool('mkvextract'), absent('mkvmerge')])
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Install tools' }))
    const dialog = await screen.findByRole('dialog', { name: 'Download video tools?' })
    expect(within(dialog).queryByRole('checkbox')).toBeNull()
  })

  it('offers ffmpeg in Portuguese', async () => {
    setup('/settings?tab=advanced', missingMerge, { language: 'pt-BR' })
    await userEvent.click(await screen.findByRole('button', { name: 'Instalar ferramentas' }))
    const dialog = await screen.findByRole('dialog', { name: 'Baixar as ferramentas de vídeo?' })
    expect(within(dialog).getByRole('checkbox', { name: 'Incluir o ffmpeg' })).toBeTruthy()
    expect(
      within(dialog).getByText('Só é necessário para extrair legendas de vídeos MP4.')
    ).toBeTruthy()
  })

  it('asks in the app first: which tool, version, server and folder; Cancel downloads nothing', async () => {
    const { install } = setup(
      '/settings?tab=advanced',
      report([tool('mkvextract'), absent('mkvmerge')])
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Install tools' }))
    const dialog = await screen.findByRole('dialog', { name: 'Download video tools?' })
    expect(dialog.textContent).toContain('mkvmerge')
    expect(dialog.textContent).toContain('103.0')
    expect(dialog.textContent).toContain('mkvtoolnix.download')
    expect(dialog.textContent).toContain('/data/bin')
    await answerToolDownload(false)
    expect(await screen.findByText(/Installation cancelled/)).toBeTruthy()
    expect(install).not.toHaveBeenCalled()
  })
})

describe('Welcome', () => {
  const steps = async (): Promise<string> =>
    (await screen.findByRole('list', { name: 'Setup assistant' })).textContent ?? ''

  const stepCount = async (): Promise<number> =>
    (await screen.findByRole('list', { name: 'Setup assistant' })).querySelectorAll('li').length

  it('has no tools screen and asks for nothing when the tools videos need come from the system', async () => {
    const { install } = setup(
      '/welcome',
      report([absent('ffmpeg'), tool('mkvextract'), tool('mkvmerge')])
    )
    await screen.findByRole('heading', { name: 'Confirm your defaults' })
    expect(await steps()).not.toContain('Video tools')
    expect(await stepCount()).toBe(2)
    expect(install).not.toHaveBeenCalled()
  })

  it('lists the tools screen when they are missing, and downloads nothing without a click', async () => {
    const { install } = setup('/welcome', missingMerge)
    await screen.findByRole('heading', { name: 'Confirm your defaults' })
    await waitFor(async () => expect(await steps()).toContain('Video tools'))
    expect(await stepCount()).toBe(3)
    expect(install).not.toHaveBeenCalled()
  })

  it('before the key too: the tools screen is listed and nothing is requested', async () => {
    const { install } = setup('/welcome', missingMerge, { onboarded: false })
    await screen.findByRole('heading', { name: 'Connect your OpenRouter account' })
    await waitFor(async () => expect(await stepCount()).toBe(3))
    expect(install).not.toHaveBeenCalled()
  })

  it('the tools screen reports the tools as ready once they show up', async () => {
    const fake = setup('/welcome', missingMerge)
    await userEvent.click(await screen.findByRole('button', { name: /Video tools/ }))
    fake.set(allSystem)
    act(() => fake.emit('sidecars:changed', null))
    expect(await screen.findByText('The tools BakaSub needs for videos are ready.')).toBeTruthy()
  })
})

describe('lost tool notice', () => {
  it('on launch says which tool, what happened, and offers the download', async () => {
    const { install } = setup('/translate', lost)
    const notice = await screen.findByRole('alert')
    expect(notice.textContent).toContain('mkvmerge was not found at /usr/bin/mkvmerge.')
    expect(install).not.toHaveBeenCalled()
    await userEvent.click(within(notice).getByRole('button', { name: 'Install tools' }))
    await answerToolDownload()
    expect(install).toHaveBeenCalledWith(['mkvmerge'])
  })

  it.each([
    [
      { reason: 'not-running' as const, foundVersion: null, minimumVersion: null },
      'mkvmerge at /usr/bin/mkvmerge no longer runs.'
    ],
    [
      { reason: 'too-old' as const, foundVersion: '90.0', minimumVersion: '103.0' },
      'mkvmerge at /usr/bin/mkvmerge is version 90.0. BakaSub needs 103.0 or later.'
    ]
  ])('explains %o', async (loss, text) => {
    setup(
      '/translate',
      report([
        absent('mkvmerge', {
          lost: { source: 'system', path: '/usr/bin/mkvmerge', ...loss }
        })
      ])
    )
    expect((await screen.findByRole('alert')).textContent).toContain(text)
  })

  it('stays out of the way when nothing was lost', async () => {
    setup('/translate', report([absent('mkvmerge'), absent('ffmpeg')]))
    expect(await screen.findByText('Video tools missing')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('appears when the Main reports a tool that stopped being available', async () => {
    const fake = setup('/translate', allSystem)
    // The installed versions live in the status bar's tooltip, not on the bar itself.
    await userEvent.hover(await screen.findByRole('link', { name: `v${APP_VERSION}` }))
    expect((await screen.findByRole('tooltip')).textContent).toContain('103.0')
    expect(screen.queryByRole('alert')).toBeNull()
    fake.set(lost)
    act(() => fake.emit('sidecars:changed', null))
    expect(await screen.findByRole('alert')).toBeTruthy()
  })

  it('a job that failed for the missing tool keeps its error and points to the notice', async () => {
    const failed = {
      id: 'a',
      kind: 'extract',
      status: 'failed',
      source: '/v/a.mkv',
      sourcePath: '/v/a.mkv',
      outputPath: null,
      error: { code: 'SIDECAR_MISSING', message: 'x' },
      warnings: [],
      progress: { step: null, stepFraction: null },
      params: {},
      createdAt: '2026-11-19T10:00:00.000Z',
      startedAt: null,
      finishedAt: null
    } as unknown as Job
    setup('/queue?job=a', lost, { jobs: [failed] })
    const error = (await screen.findByText(/mkvtoolnix is not installed/)).closest<HTMLElement>(
      '[role="alert"]'
    )!
    expect(await within(error).findByText('The notice at the top says what happened.')).toBeTruthy()
    // Said once, with one download button: both belong to the notice.
    expect(screen.getAllByText('mkvmerge was not found at /usr/bin/mkvmerge.')).toHaveLength(1)
    expect(screen.getAllByRole('button', { name: 'Install tools' })).toHaveLength(1)
    expect(within(error).queryByRole('button')).toBeNull()
  })
})
