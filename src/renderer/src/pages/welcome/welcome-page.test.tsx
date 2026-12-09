// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  ApiKeyStatus,
  IpcResult,
  ModelList,
  PublicSettings,
  SidecarInstallResult,
  SidecarReport,
  SidecarToolStatus
} from '@shared/ipc-contract'
import { App } from '@renderer/app/app'
import { createAppRouter } from '@renderer/app/router'
import { i18n } from '@renderer/i18n'
import { answerToolDownload } from '@renderer/test/tool-download'
import { installFakeApi, ok } from '@renderer/test/fake-api'
import { onboardedSettings } from '@renderer/test/fixtures'

const fresh: PublicSettings = {
  ...onboardedSettings,
  'translation.defaultModel': null,
  'translation.defaultTargetLang': null,
  'ui.language': null,
  'translation.targetLangs': [],
  'models.favorites': []
}

const catalog: ModelList = {
  fetchedAt: '2026-11-19T00:00:00.000Z',
  offline: false,
  // The first one the catalog has is proposed; the unknown id is skipped.
  recommended: ['not/in-catalog', 'google/gemini-flash', 'meta/llama:free'],
  models: [
    {
      id: 'google/gemini-flash',
      name: 'Gemini Flash',
      contextLength: 1_000_000,
      maxCompletionTokens: null,
      isModerated: false,
      pricing: { prompt: 0.0000003, completion: 0.0000025 },
      structuredOutputs: true,
      responseFormat: true,
      episodeCost: 0.02
    },
    {
      id: 'meta/llama:free',
      name: 'Llama Free',
      contextLength: 128_000,
      maxCompletionTokens: null,
      isModerated: true,
      pricing: { prompt: 0, completion: 0 },
      structuredOutputs: false,
      responseFormat: true,
      episodeCost: 0.02
    }
  ]
}

const tool = (name: string, ok: boolean): SidecarToolStatus => ({
  name,
  required: true,
  requiredVersion: '1',
  installedVersion: ok ? '1' : null,
  source: ok ? 'system' : null,
  state: ok ? 'ok' : 'missing',
  path: ok ? `/usr/bin/${name}` : null,
  lost: null
})

const toolsReport = (ready: boolean): SidecarReport => ({
  checkedAt: '',
  manifestUpdatedAt: '',
  offline: false,
  installDir: '',
  tools: [tool('mkvextract', ready), tool('mkvmerge', ready)],
  ready
})

type InstallImpl = () => Promise<IpcResult<SidecarInstallResult>>

function setup(initial: {
  key: boolean
  settings: PublicSettings
  /** Tools not installed yet: the report says so until `install` succeeds. */
  toolsMissing?: boolean
  install?: InstallImpl
  models?: ModelList
}): {
  setApiKey: ReturnType<typeof vi.fn>
  update: ReturnType<typeof vi.fn>
  install: ReturnType<typeof vi.fn>
  onboardingFinished: ReturnType<typeof vi.fn>
  router: ReturnType<typeof createAppRouter>
} {
  let key: ApiKeyStatus = { present: initial.key, protection: 'os' }
  let settings = initial.settings
  let toolsReady = !initial.toolsMissing
  const setApiKey = vi.fn(async (k: string) => {
    if (k === 'bad') return { ok: false as const, error: { code: 'LLM_AUTH', message: 'x' } }
    key = { present: true, protection: 'os' }
    return { ok: true as const, data: key }
  })
  const update = vi.fn(async (patch: Partial<PublicSettings>) => {
    settings = { ...settings, ...patch }
    return { ok: true as const, data: settings }
  })
  const onboardingFinished = vi.fn(() => ok({ acknowledged: true as const }))
  const install = vi.fn(
    initial.install ??
      (async () => {
        toolsReady = true
        return { ok: true as const, data: { outcome: 'installed' as const, tools: ['mkvmerge'] } }
      })
  )
  installFakeApi({
    app: { onboardingFinished },
    jobs: { list: () => ok([]) },
    sidecars: { check: () => ok(toolsReport(toolsReady)), install },
    settings: {
      apiKeyStatus: () => ok(key),
      get: () => ok(settings),
      setApiKey,
      update,
      tmdbKeyStatus: () => ok({ present: false })
    },
    models: { list: () => ok(initial.models ?? catalog) }
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: ['/translate'] })
  })
  render(<App queryClient={queryClient} router={router} />)
  return { setApiKey, update, install, onboardingFinished, router }
}

afterEach(async () => {
  cleanup()
  vi.restoreAllMocks()
  await i18n.changeLanguage('en')
})

const defaultsHeading = 'Confirm your defaults'

describe('Setup, two screens', () => {
  it('redirects to /welcome while the key is missing, and opens on the key step', async () => {
    setup({ key: false, settings: fresh })
    expect(
      await screen.findByRole('heading', { name: 'Connect your OpenRouter account' })
    ).toBeTruthy()
    expect(screen.queryByRole('navigation', { name: 'Navigation' })).toBeNull()
    expect((screen.getByRole('button', { name: 'Continue' }) as HTMLButtonElement).disabled).toBe(
      true
    )
    // Only two screens: the key and the defaults.
    const stepList = screen.getByRole('list', { name: 'Setup assistant' })
    expect(within(stepList).getAllByRole('listitem')).toHaveLength(2)
    expect(stepList.className).toContain('flex')
    expect(stepList.className).toContain('md:grid')
  })

  it('a rejected key shows why; a valid key unlocks the defaults', async () => {
    const { setApiKey } = setup({ key: false, settings: fresh })
    const input = await screen.findByLabelText('OpenRouter API key')
    await userEvent.type(input, 'bad')
    await userEvent.click(screen.getByRole('button', { name: 'Check and save' }))
    expect(await screen.findByText(/OpenRouter rejected the API key/)).toBeTruthy()
    await userEvent.clear(input)
    await userEvent.type(input, 'sk-or-v1-good')
    await userEvent.click(screen.getByRole('button', { name: 'Check and save' }))
    expect(await screen.findByText('Key saved')).toBeTruthy()
    expect(setApiKey).toHaveBeenLastCalledWith('sk-or-v1-good')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByRole('heading', { name: defaultsHeading })).toBeTruthy()
  })

  it('proposes the first recommended model and the system language, saved only on confirm', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['pt-BR', 'en'])
    const { update, router, onboardingFinished } = setup({ key: true, settings: fresh })
    expect(await screen.findByRole('heading', { name: defaultsHeading })).toBeTruthy()
    expect(await screen.findByText('Gemini Flash')).toBeTruthy()
    expect(screen.getByText('≈ $0.02 per 40-min episode')).toBeTruthy()
    expect(screen.getByText('Brazilian Portuguese')).toBeTruthy()
    expect(update).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Start translating' }))
    expect(update).toHaveBeenCalledWith({
      'models.favorites': ['google/gemini-flash'],
      'translation.defaultModel': 'google/gemini-flash',
      'translation.targetLangs': ['pt-BR'],
      'translation.defaultTargetLang': 'pt-BR'
    })
    expect(onboardingFinished).toHaveBeenCalledOnce()
    expect(await screen.findByRole('button', { name: 'Select several files' })).toBeTruthy()
    expect(router.state.location.pathname).toBe('/translate')
  })

  /** The value shown in the "Translate into" row (the app language select also reads names). */
  const targetRow = (): HTMLElement =>
    screen.getByText('Translate into').parentElement as HTMLElement

  it('an app language the person translates from gives way to the system one', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['pt-BR', 'en'])
    setup({ key: true, settings: { ...fresh, 'ui.language': 'en' } })
    await screen.findByText('Gemini Flash')
    expect(within(targetRow()).getByText('Brazilian Portuguese')).toBeTruthy()
  })

  it('an app language that is not a source is the proposal', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['es-MX'])
    const { update } = setup({ key: true, settings: { ...fresh, 'ui.language': 'pt-BR' } })
    await userEvent.click(await screen.findByRole('button', { name: 'Começar a traduzir' }))
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ 'translation.defaultTargetLang': 'pt-BR' })
    )
  })

  it('a regional system language proposes its target language', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-US', 'es-MX'])
    setup({ key: true, settings: { ...fresh, 'ui.language': 'en' } })
    await screen.findByText('Gemini Flash')
    expect(within(targetRow()).getByText('Spanish')).toBeTruthy()
  })

  it('only source languages left: nothing is proposed and the person chooses', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-US', 'en'])
    setup({ key: true, settings: { ...fresh, 'ui.language': 'en' } })
    await screen.findByText('Gemini Flash')
    expect(within(targetRow()).getByText('Not chosen')).toBeTruthy()
    expect(screen.getByText('Choose a language to continue.')).toBeTruthy()
    expect(
      (screen.getByRole('button', { name: 'Start translating' }) as HTMLButtonElement).disabled
    ).toBe(true)
  })

  it('changing the app language in the setup changes the proposal', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['en-US'])
    const { update } = setup({ key: true, settings: { ...fresh, 'ui.language': 'en' } })
    await screen.findByText('Gemini Flash')
    expect(within(targetRow()).getByText('Not chosen')).toBeTruthy()
    await userEvent.click(screen.getByRole('combobox', { name: 'Language' }))
    await userEvent.click(await screen.findByRole('option', { name: /português/i }))
    await userEvent.click(await screen.findByRole('button', { name: 'Começar a traduzir' }))
    expect(update).toHaveBeenLastCalledWith(
      expect.objectContaining({ 'translation.defaultTargetLang': 'pt-BR' })
    )
  })

  it('a language the person chose is not replaced when the app language changes', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['pt-BR'])
    const { update } = setup({
      key: true,
      settings: {
        ...fresh,
        'ui.language': 'en',
        'translation.targetLangs': ['fr'],
        'translation.defaultTargetLang': 'fr'
      }
    })
    await screen.findByText('Gemini Flash')
    expect(within(targetRow()).getByText('French')).toBeTruthy()
    await userEvent.click(screen.getByRole('combobox', { name: 'Language' }))
    await userEvent.click(await screen.findByRole('option', { name: /português/i }))
    await userEvent.click(await screen.findByRole('button', { name: 'Começar a traduzir' }))
    expect(update).not.toHaveBeenCalledWith(
      expect.objectContaining({ 'translation.defaultTargetLang': expect.anything() })
    )
  })

  it('the saved key and the finished step show a green check', async () => {
    setup({ key: false, settings: fresh })
    const input = await screen.findByLabelText('OpenRouter API key')
    await userEvent.type(input, 'sk-or-v1-good')
    await userEvent.click(screen.getByRole('button', { name: 'Check and save' }))
    const saved = await screen.findByText('Key saved')
    expect(saved.parentElement?.querySelector('svg')?.getAttribute('class')).toContain(
      'text-success'
    )
    const steps = within(screen.getByRole('list', { name: 'Setup assistant' })).getAllByRole(
      'listitem'
    )
    expect(steps[0].querySelector('span')?.className).toContain('text-success')
    expect(steps[1].querySelector('span')?.className).not.toContain('text-success')
  })

  it('Change on the model saves the proposal first, then opens the list', async () => {
    const { update } = setup({ key: true, settings: fresh })
    await screen.findByText('Gemini Flash')
    await userEvent.click(screen.getAllByRole('button', { name: 'Change' })[0])
    expect(update).toHaveBeenCalledWith(
      expect.objectContaining({ 'translation.defaultModel': 'google/gemini-flash' })
    )
    // The picker opens with the proposal already the default.
    expect(await screen.findByText('Default')).toBeTruthy()
    await userEvent.click(screen.getByText('Llama Free'))
    await userEvent.click(await screen.findByRole('button', { name: 'Make default' }))
    expect(update).toHaveBeenLastCalledWith({
      'models.favorites': ['google/gemini-flash', 'meta/llama:free'],
      'translation.defaultModel': 'meta/llama:free'
    })
  })

  it('without a recommendation the model has to be chosen', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['pt-BR'])
    setup({ key: true, settings: fresh, models: { ...catalog, recommended: [] } })
    expect(await screen.findByText('Add a model to favorites to continue.')).toBeTruthy()
    expect(
      (screen.getByRole('button', { name: 'Start translating' }) as HTMLButtonElement).disabled
    ).toBe(true)
    await userEvent.click(await screen.findByText('Gemini Flash'))
    await waitFor(() =>
      expect(
        (screen.getByRole('button', { name: 'Start translating' }) as HTMLButtonElement).disabled
      ).toBe(false)
    )
  })

  it('the language can be chosen on the first screen, and the setup switches to it', async () => {
    const { update } = setup({ key: false, settings: fresh })
    await userEvent.click(await screen.findByRole('combobox', { name: 'Language' }))
    await userEvent.click(await screen.findByRole('option', { name: /português/i }))
    expect(update).toHaveBeenCalledWith({ 'ui.language': 'pt-BR' })
    expect(
      await screen.findByRole('heading', { name: 'Conecte sua conta do OpenRouter' })
    ).toBeTruthy()
  })
})

describe('Setup, video tools', () => {
  const stepItems = (): HTMLElement[] =>
    within(screen.getByRole('list', { name: 'Setup assistant' })).getAllByRole('listitem')

  /** Defaults filled (jsdom's English is never proposed as a target), then on to the tools. */
  async function openToolsStep(): Promise<void> {
    await screen.findByText('Gemini Flash')
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }))
    expect(await screen.findByRole('heading', { name: 'Video tools' })).toBeTruthy()
  }

  it('missing tools: the screen is listed from the start, and nothing is downloaded', async () => {
    const { install } = setup({ key: true, settings: fresh, toolsMissing: true })
    expect(await screen.findByRole('heading', { name: defaultsHeading })).toBeTruthy()
    await waitFor(() => expect(stepItems()).toHaveLength(3))
    expect(stepItems()[2].textContent).toContain('Video tools')
    await screen.findByText('Gemini Flash')
    expect(install).not.toHaveBeenCalled()
  })

  it('saving the key and reaching the defaults downloads nothing', async () => {
    const { install } = setup({ key: false, settings: fresh, toolsMissing: true })
    await waitFor(() => expect(stepItems()).toHaveLength(3))
    await userEvent.type(await screen.findByLabelText('OpenRouter API key'), 'sk-or-v1-good')
    await userEvent.click(screen.getByRole('button', { name: 'Check and save' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Continue' }))
    expect(await screen.findByRole('heading', { name: defaultsHeading })).toBeTruthy()
    await screen.findByText('Gemini Flash')
    expect(install).not.toHaveBeenCalled()
  })

  it('tools already on the system: no tools screen, nothing is downloaded', async () => {
    const { install } = setup({ key: true, settings: fresh })
    await screen.findByText('Gemini Flash')
    expect(stepItems()).toHaveLength(2)
    expect(screen.getByRole('button', { name: 'Start translating' })).toBeTruthy()
    expect(install).not.toHaveBeenCalled()
  })

  it('the button downloads once; the screen stays with a green check when it works', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['pt-BR'])
    const { install, onboardingFinished } = setup({
      key: true,
      settings: fresh,
      toolsMissing: true
    })
    await openToolsStep()
    expect(install).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole('button', { name: 'Install tools' }))
    await answerToolDownload()
    expect(install).toHaveBeenCalledExactlyOnceWith(['mkvextract', 'mkvmerge'])
    expect(await screen.findByText('The tools BakaSub needs for videos are ready.')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Video tools' })).toBeTruthy()
    expect(stepItems()).toHaveLength(3)
    expect(stepItems()[2].querySelector('span')?.className).toContain('text-success')
    await userEvent.click(screen.getByRole('button', { name: 'Start translating' }))
    expect(onboardingFinished).toHaveBeenCalledOnce()
  })

  it('declining the download says so on the screen and installs nothing', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['pt-BR'])
    const { install } = setup({ key: true, settings: fresh, toolsMissing: true })
    await openToolsStep()
    await userEvent.click(screen.getByRole('button', { name: 'Install tools' }))
    await answerToolDownload(false)
    expect(await screen.findByText(/Installation cancelled/)).toBeTruthy()
    expect(install).not.toHaveBeenCalled()
    expect(stepItems()).toHaveLength(3)
  })

  it('a failed download shows why, and the setup can still be finished', async () => {
    vi.spyOn(navigator, 'languages', 'get').mockReturnValue(['pt-BR'])
    const { onboardingFinished } = setup({
      key: true,
      settings: fresh,
      toolsMissing: true,
      install: async () => ({ ok: false, error: { code: 'NETWORK', message: 'offline' } })
    })
    await openToolsStep()
    await userEvent.click(screen.getByRole('button', { name: 'Install tools' }))
    await answerToolDownload()
    expect(await screen.findByRole('alert')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Start translating' }))
    expect(onboardingFinished).toHaveBeenCalledOnce()
  })
})
