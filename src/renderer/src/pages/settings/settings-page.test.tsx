// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Job, PublicSettings } from '@shared/ipc-contract'
import { App } from '@renderer/app/app'
import { createAppRouter } from '@renderer/app/router'
import { i18n } from '@renderer/i18n'
import { installFakeApi, ok } from '@renderer/test/fake-api'
import { onboardedSettings } from '@renderer/test/fixtures'

function setup(
  jobs: Job[] = [],
  entry = '/settings',
  opts: { tmdb?: boolean } = {}
): {
  router: ReturnType<typeof createAppRouter>
  update: ReturnType<typeof vi.fn>
  reset: ReturnType<typeof vi.fn>
  prune: ReturnType<typeof vi.fn>
  purge: ReturnType<typeof vi.fn>
} {
  let settings: PublicSettings = { ...onboardedSettings }
  const update = vi.fn(async (patch: Partial<PublicSettings>) => {
    settings = { ...settings, ...patch }
    return { ok: true as const, data: settings }
  })
  const reset = vi.fn(async () => ({ ok: true as const, data: onboardedSettings }))
  const prune = vi.fn(async () =>
    ok({ deleted: 12, stats: { rows: 0, bytes: 0, oldestUsedAt: null } })
  )
  const purge = vi.fn(async () => ok({ deleted: 4 }))
  installFakeApi({
    jobs: { list: () => ok(jobs), purge },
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
      apiKeyStatus: () => ok({ present: true, protection: 'os' as const }),
      tmdbKeyStatus: () => ok({ present: opts.tmdb ?? false }),
      get: () => ok(settings),
      update,
      reset
    },
    presets: { list: () => ok([]) },
    memory: {
      stats: () =>
        ok({ rows: 1200, bytes: 3 * 1024 * 1024, oldestUsedAt: '2026-10-01T00:00:00.000Z' }),
      prune
    },
    models: {
      freeQuota: () =>
        ok({
          tier: 'over-10' as const,
          source: 'auto' as const,
          limit: 1000,
          used: 12,
          remaining: 988
        })
    },
    app: {
      getInfo: () =>
        ok({
          name: 'BakaSub',
          version: '0.1.0',
          platform: 'linux' as const,
          arch: 'x64',
          electron: '44',
          isDev: false,
          userDataPath: '/u'
        }),
      getUpdateState: () => ok({ state: 'not-available' as const, current: '0.1.0' }),
      checkUpdate: () =>
        ok({
          current: '0.1.0',
          latest: '0.1.0',
          updateAvailable: false,
          publishedAt: '',
          offline: false
        })
    }
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: [entry] })
  })
  render(<App queryClient={queryClient} router={router} />)
  return { update, reset, prune, purge, router }
}

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

const tab = async (name: string): Promise<void> =>
  userEvent.click(await screen.findByRole('tab', { name }))

describe('Settings', () => {
  it('numbers save on blur only when in range', async () => {
    const { update } = setup()
    await tab('Advanced')
    const field = await screen.findByLabelText('Jobs at the same time')
    await userEvent.clear(field)
    await userEvent.type(field, '9')
    await userEvent.tab()
    expect(update).not.toHaveBeenCalled()
    expect(screen.getByText('Use a value from 1 to 4.')).toBeTruthy()
    await userEvent.clear(field)
    await userEvent.type(field, '3')
    await userEvent.tab()
    expect(update).toHaveBeenCalledWith({ 'jobs.concurrency': 3 })
  })

  it('notifications: general switch plus categories that only apply with it on', async () => {
    const { update } = setup()
    const batches = await screen.findByRole('switch', { name: 'Batches' })
    await userEvent.click(batches)
    expect(update).toHaveBeenLastCalledWith({ 'notifications.batch': false })
    await userEvent.click(screen.getByRole('switch', { name: 'System notifications' }))
    expect(update).toHaveBeenLastCalledWith({ 'notifications.enabled': false })
    await waitFor(() =>
      expect((screen.getByRole('switch', { name: 'Jobs' }) as HTMLButtonElement).disabled).toBe(
        true
      )
    )
  })

  it('notification categories are a labelled group under the general switch', async () => {
    setup()
    const group = await screen.findByRole('group', { name: 'System notifications' })
    expect(within(group).getByRole('switch', { name: 'Jobs' })).toBeTruthy()
    expect(within(group).getByRole('switch', { name: 'Batches' })).toBeTruthy()
    expect(within(group).getByRole('switch', { name: 'Updates' })).toBeTruthy()
    await userEvent.click(screen.getByRole('switch', { name: 'System notifications' }))
    await waitFor(() =>
      expect((screen.getByRole('switch', { name: 'Updates' }) as HTMLButtonElement).disabled).toBe(
        true
      )
    )
  })

  it('the auto-confirm amount is saved', async () => {
    const { update } = setup()
    await tab('Translation')
    const field = await screen.findByLabelText('Translate without asking below')
    await userEvent.type(field, '0.5')
    await userEvent.tab()
    expect(update).toHaveBeenLastCalledWith({ 'preflight.autoConfirmBelowUsd': 0.5 })
  })

  it('switching the language changes the app (and the guides)', async () => {
    const { update } = setup()
    await userEvent.click(await screen.findByRole('combobox', { name: 'Language' }))
    await userEvent.click(await screen.findByRole('option', { name: /português/i }))
    expect(update).toHaveBeenCalledWith({ 'ui.language': 'pt-BR' })
    await waitFor(() => expect(i18n.language).toBe('pt-BR'))
  })

  it('advanced: quota, seconds stored as ms, restore defaults', async () => {
    const { update, reset } = setup()
    await tab('Advanced')
    expect(await screen.findByText('12 of 1,000 requests used')).toBeTruthy()
    const base = screen.getByLabelText('First wait between attempts')
    await userEvent.clear(base)
    await userEvent.type(base, '2')
    await userEvent.tab()
    expect(update).toHaveBeenCalledWith({ 'llm.retry.baseDelayMs': 2000 })
    await userEvent.click(screen.getByRole('button', { name: 'Restore defaults' }))
    expect(reset).toHaveBeenCalledWith(
      expect.arrayContaining([
        'jobs.concurrency',
        'llm.rateLimit.freeRpm',
        'llm.rateLimit.paidRpm',
        'llm.rateLimit.freeTier',
        'llm.retry.chunkRounds',
        'llm.concurrency.perJob',
        'llm.concurrency.paidMaxInFlight',
        'llm.concurrency.freeMaxInFlight',
        'logs.level'
      ])
    )
  })

  it('advanced: parallel settings show the recommended band and warn outside it', async () => {
    const { update } = setup()
    await tab('Advanced')
    const perJob = await screen.findByLabelText('Parallel requests per file')
    expect(screen.getByText('Recommended: 2 to 4')).toBeTruthy()
    // One ruler per parallel setting: green band, marker on the value.
    expect(document.querySelectorAll('[data-testid="range-track"]')).toHaveLength(3)
    const marker = (): Element | null =>
      perJob.closest('.grid')!.querySelector('[data-testid="range-marker"]')
    expect(marker()?.hasAttribute('data-off')).toBe(false)
    expect(screen.queryByText(/translation may read less consistently/)).toBeNull()
    expect(screen.queryByText(/Some requests will wait/)).toBeNull()

    await userEvent.clear(perJob)
    await userEvent.type(perJob, '6')
    // Avisa enquanto digita, antes de salvar; não bloqueia.
    expect(screen.getByText(/translation may read less consistently/)).toBeTruthy()
    expect(marker()?.hasAttribute('data-off')).toBe(true)
    await userEvent.tab()
    expect(update).toHaveBeenCalledWith({ 'llm.concurrency.perJob': 6 })
    // 2 jobs × 6 = 12 requisições contra um teto de 8.
    expect(
      await screen.findByText(/2 jobs use up to 6 requests each, 12 in total, above the limit of 8/)
    ).toBeTruthy()

    const freeGroup = screen.getByRole('region', { name: 'Free models' })
    const free = within(freeGroup).getByLabelText('Simultaneous requests')
    await userEvent.clear(free)
    await userEvent.type(free, '1')
    expect(screen.getAllByText('Sequential translation is much slower.')).toHaveLength(1)
  })

  it('job history: deleting old records asks first and says it is permanent', async () => {
    const { purge } = setup()
    await tab('Translation')
    const select = await screen.findByRole('combobox', { name: 'Delete records older than' })
    expect(select.textContent).toContain('90 days')
    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    const dialog = await screen.findByRole('dialog', { name: 'Are you sure you want to delete?' })
    expect(within(dialog).getByText(/more than 90 days ago/)).toBeTruthy()
    expect(within(dialog).getByText(/Jobs still in the Queue stay/)).toBeTruthy()
    expect(within(dialog).getByText(/cannot be undone/)).toBeTruthy()
    expect(purge).not.toHaveBeenCalled()
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(purge).not.toHaveBeenCalled()

    await userEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Delete' })
    )
    await waitFor(() => expect(purge).toHaveBeenCalledWith({ olderThanDays: 90 }))
    expect(await screen.findByText('4 jobs deleted.')).toBeTruthy()
  })

  it('cache: size and prune; disabled while a job runs', async () => {
    const { prune } = setup()
    await tab('Translation')
    expect(await screen.findByText('1,200 lines', { exact: false })).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(prune).toHaveBeenCalledWith(30)
    cleanup()
    setup([
      {
        id: 'r',
        kind: 'translate',
        batchId: null,
        status: 'running',
        step: 'translate',
        source: 'a.srt',
        progress: { step: 'translate' },
        result: null,
        error: null,
        attempt: 1,
        createdAt: '2026-11-19T10:00:00.000Z',
        updatedAt: '2026-11-19T10:00:00.000Z',
        startedAt: null,
        finishedAt: null
      }
    ])
    await tab('Translation')
    expect(await screen.findByText(/Wait for the running jobs to finish/)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Remove' }) as HTMLButtonElement).disabled).toBe(
      true
    )
  })

  it('translation: "Translate from" and "Translate into" are the same list with "Add language"', async () => {
    const { update } = setup()
    await tab('Translation')
    expect(await screen.findByText('Translate from')).toBeTruthy()
    expect(screen.getByText('Translate into')).toBeTruthy()
    // One "Add language" per list, and no long checkbox list (that stays in the setup assistant).
    expect(screen.getAllByRole('combobox', { name: 'Add language' })).toHaveLength(2)
    expect(screen.queryByPlaceholderText('Search languages')).toBeNull()
    // A single item cannot be removed; the default is marked.
    expect(
      (screen.getByRole('button', { name: 'Remove English' }) as HTMLButtonElement).disabled
    ).toBe(true)
    expect(screen.getByText('Default')).toBeTruthy()

    // Add a target language through the search, then make it the default.
    await userEvent.click(screen.getAllByRole('combobox', { name: 'Add language' })[1])
    await userEvent.type(await screen.findByPlaceholderText('Search languages'), 'span')
    await userEvent.click(await screen.findByRole('option', { name: /^Spanish\s*es$/ }))
    expect(update).toHaveBeenLastCalledWith({
      'translation.targetLangs': ['pt-BR', 'es'],
      'translation.defaultTargetLang': 'pt-BR'
    })
    await userEvent.click(await screen.findByRole('button', { name: 'Make default' }))
    expect(update).toHaveBeenLastCalledWith({
      'translation.targetLangs': ['pt-BR', 'es'],
      'translation.defaultTargetLang': 'es'
    })

    // Removing the default promotes the next language.
    await userEvent.click(screen.getByRole('button', { name: /Remove Spanish/ }))
    expect(update).toHaveBeenLastCalledWith({
      'translation.targetLangs': ['pt-BR'],
      'translation.defaultTargetLang': 'pt-BR'
    })
  })

  it('translation: "Translate from" adds and reorders', async () => {
    const { update } = setup()
    await tab('Translation')
    await userEvent.click((await screen.findAllByRole('combobox', { name: 'Add language' }))[0])
    await userEvent.type(await screen.findByPlaceholderText('Search languages'), 'japan')
    await userEvent.click(await screen.findByRole('option', { name: /Japanese/ }))
    expect(update).toHaveBeenLastCalledWith({ 'tracks.preferredSourceLangs': ['en', 'ja'] })
    await userEvent.click(await screen.findByRole('button', { name: 'Move Japanese up' }))
    expect(update).toHaveBeenLastCalledWith({ 'tracks.preferredSourceLangs': ['ja', 'en'] })
  })

  it('advanced: restore defaults comes first, detailed logs and video tools are here', async () => {
    setup()
    await tab('Advanced')
    const restore = await screen.findByRole('button', { name: 'Restore defaults' })
    const jobs = screen.getByLabelText('Jobs at the same time')
    expect(restore.compareDocumentPosition(jobs) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getByRole('switch', { name: 'Detailed logs' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Video tools' })).toBeTruthy()
  })

  it('advanced: paid and free models in their own groups, shared settings apart', async () => {
    setup()
    await tab('Advanced')
    const paid = await screen.findByRole('region', { name: 'Paid models' })
    const free = screen.getByRole('region', { name: 'Free models' })
    const jobs = screen.getByRole('region', { name: 'Jobs' })
    const retries = screen.getByRole('region', { name: 'Attempts and waits' })

    expect(within(paid).getByLabelText('Simultaneous requests')).toBeTruthy()
    expect(within(paid).getByLabelText('Requests per minute')).toBeTruthy()
    expect(within(paid).getByText('Recommended: 4 to 12')).toBeTruthy()
    expect(within(paid).queryByText(/Used today/)).toBeNull()

    expect(within(free).getByText(/Used today/)).toBeTruthy()
    expect(within(free).getByRole('combobox', { name: 'Free-model tier' })).toBeTruthy()
    expect(within(free).getByLabelText('Simultaneous requests')).toBeTruthy()
    expect(within(free).getByLabelText('Requests per minute')).toBeTruthy()
    expect(within(free).getByText('Recommended: 2 to 3')).toBeTruthy()

    expect(within(jobs).getByLabelText('Jobs at the same time')).toBeTruthy()
    expect(within(jobs).getByText('Recommended: 2 to 4')).toBeTruthy()
    expect(within(retries).getByLabelText('First wait between attempts')).toBeTruthy()
    for (const group of [jobs, retries]) {
      expect(within(group).queryByLabelText('Simultaneous requests')).toBeNull()
      expect(within(group).queryByLabelText('Requests per minute')).toBeNull()
    }
  })

  it('keys: "How to get" only while the key is missing', async () => {
    setup()
    await tab('Keys')
    // OpenRouter key and OpenSubtitles key: OpenRouter present, TMDB missing.
    await screen.findByText('TMDB (optional)')
    expect(screen.getAllByRole('button', { name: /How to get/ }).length).toBeGreaterThan(0)
    expect(screen.queryByRole('button', { name: /OpenRouter key/ })).toBeNull()
    cleanup()
    setup([], '/settings?tab=keys', { tmdb: true })
    await screen.findByText('TMDB (optional)')
    expect(screen.queryByRole('button', { name: /TMDB key/ })).toBeNull()
  })

  it('old links still work: ?tab=cache and ?tab=tools, and the Languages page', async () => {
    const a = setup([], '/settings?tab=cache')
    expect(
      (await screen.findByRole('tab', { name: 'Translation' })).getAttribute('data-state')
    ).toBe('active')
    await waitFor(() => expect(a.router.state.location.search).toEqual({ tab: 'translation' }))
    cleanup()
    const b = setup([], '/settings?tab=tools')
    expect((await screen.findByRole('tab', { name: 'Advanced' })).getAttribute('data-state')).toBe(
      'active'
    )
    await waitFor(() => expect(b.router.state.location.search).toEqual({ tab: 'advanced' }))
    cleanup()
    const c = setup([], '/languages')
    await waitFor(() => expect(c.router.state.location.pathname).toBe('/settings'))
    expect(c.router.state.location.search).toEqual({ tab: 'translation' })
  })

  it('hides the Integrations tab on desktop by default and redirects ?tab=integrations to General', async () => {
    const { router } = setup([], '/settings?tab=integrations')
    expect((await screen.findByRole('tab', { name: 'General' })).getAttribute('data-state')).toBe(
      'active'
    )
    expect(screen.queryByRole('tab', { name: 'Integrations' })).toBeNull()
    await waitFor(() => expect(router.state.location.search).toEqual({ tab: 'general' }))
  })

  it('about shows the TMDB notice', async () => {
    setup()
    await tab('About')
    expect(await screen.findByText(/not endorsed or certified by TMDB/)).toBeTruthy()
    expect(screen.getByText('You have the latest version.')).toBeTruthy()
  })

  it('uses mobile-friendly tab scrolling, notification indentation and responsive select widths', async () => {
    setup()
    const tablist = await screen.findByRole('tablist')
    expect(tablist.className).toContain('overflow-x-auto')
    expect(tablist.className).toContain('flex-nowrap')
    expect(tablist.className).toContain('max-w-full')

    const langSelect = screen.getByRole('combobox', { name: 'Language' })
    expect(langSelect.className).toContain('w-full')
    expect(langSelect.className).toContain('sm:w-56')

    const notifyGroup = screen.getByRole('group', { name: 'System notifications' })
    expect(notifyGroup.className).toContain('ml-1.5')
    expect(notifyGroup.className).toContain('pl-3')
    expect(notifyGroup.className).toContain('sm:ml-3')
    expect(notifyGroup.className).toContain('sm:pl-6')

    await tab('Translation')
    const presetSelect = await screen.findByRole('combobox', { name: 'Default preset' })
    expect(presetSelect.className).toContain('w-full')
    expect(presetSelect.className).toContain('sm:w-56')

    const pruneSelect = screen.getByRole('combobox', { name: 'Remove lines not used for' })
    expect(pruneSelect.className).toContain('w-full')
    expect(pruneSelect.className).toContain('sm:w-48')

    const addLangBtn = screen.getAllByRole('combobox', { name: 'Add language' })[0]
    expect(addLangBtn.parentElement?.className).toContain('w-full')
    expect(addLangBtn.parentElement?.className).toContain('max-w-72')

    await tab('Advanced')
    const tierSelect = await screen.findByRole('combobox', { name: 'Free-model tier' })
    expect(tierSelect.className).toContain('w-full')
    expect(tierSelect.className).toContain('sm:w-56')
  })
})
