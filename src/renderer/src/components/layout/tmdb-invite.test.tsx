// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Job, PublicSettings } from '@shared/ipc-contract'
import { App } from '@renderer/app/app'
import { createAppRouter } from '@renderer/app/router'
import { installFakeApi, ok } from '@renderer/test/fake-api'
import { onboardedSettings } from '@renderer/test/fixtures'

const job = (status: Job['status'], kind: Job['kind'] = 'pipeline'): Job => ({
  id: `${kind}-${status}`,
  kind,
  batchId: null,
  status,
  step: null,
  source: 'a.mkv',
  progress: { step: null },
  result: null,
  error: null,
  attempt: 1,
  createdAt: '2026-11-19T10:00:00.000Z',
  updatedAt: '2026-11-19T10:00:00.000Z',
  startedAt: null,
  finishedAt: null
})

function setup(opts: { jobs: Job[]; tmdbKey?: boolean; dismissed?: boolean }): {
  update: ReturnType<typeof vi.fn>
  router: ReturnType<typeof createAppRouter>
} {
  let settings: PublicSettings = {
    ...onboardedSettings,
    'tmdb.inviteDismissed': !!opts.dismissed
  }
  const update = vi.fn(async (patch: Partial<PublicSettings>) => {
    settings = { ...settings, ...patch }
    return { ok: true as const, data: settings }
  })
  installFakeApi({
    jobs: { list: () => ok(opts.jobs) },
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
      get: () => ok(settings),
      update,
      tmdbKeyStatus: () => ok({ present: !!opts.tmdbKey })
    }
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: ['/translate'] })
  })
  render(<App queryClient={queryClient} router={router} />)
  return { update, router }
}

afterEach(cleanup)

describe('TMDB invitation', () => {
  it('is not part of the first run: nothing is shown before a translation is done', async () => {
    setup({ jobs: [job('running'), job('failed')] })
    await screen.findByRole('button', { name: 'Select several files' })
    expect(screen.queryByText('First translation done')).toBeNull()
  })

  it('appears after the first translation, and "Not now" is remembered', async () => {
    const { update } = setup({ jobs: [job('completed')] })
    expect(await screen.findByText('First translation done')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Not now' }))
    expect(update).toHaveBeenCalledWith({ 'tmdb.inviteDismissed': true })
    expect(screen.queryByText('First translation done')).toBeNull()
  })

  it('"Add TMDB key" opens Settings on the keys tab', async () => {
    const { router } = setup({ jobs: [job('completed-with-warnings')] })
    await userEvent.click(await screen.findByRole('link', { name: 'Add TMDB key' }))
    expect(router.state.location.pathname).toBe('/settings')
    expect(router.state.location.search).toEqual({ tab: 'keys' })
  })

  it('stays away when dismissed, when the key exists, or after an extraction only', async () => {
    for (const opts of [
      { jobs: [job('completed')], dismissed: true },
      { jobs: [job('completed')], tmdbKey: true },
      { jobs: [job('completed', 'extract'), job('completed', 'mux')] }
    ]) {
      setup(opts)
      await screen.findByRole('button', { name: 'Select several files' })
      expect(screen.queryByText('First translation done')).toBeNull()
      cleanup()
    }
  })
})
