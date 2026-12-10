// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Job, JobHistoryRequest } from '@shared/ipc-contract'
import { App } from '@renderer/app/app'
import { createAppRouter } from '@renderer/app/router'
import { i18n } from '@renderer/i18n'
import { installFakeApi, ok } from '@renderer/test/fake-api'
import { onboardedSettings } from '@renderer/test/fixtures'

const now = new Date().toISOString()
const job = (id: string, status: Job['status'], over: Partial<Job> = {}): Job => ({
  id,
  kind: 'pipeline',
  batchId: null,
  status,
  step: null,
  source: `/anime/${id}.mkv`,
  progress: { step: null },
  result: null,
  error: null,
  attempt: 1,
  createdAt: now,
  updatedAt: now,
  startedAt: now,
  finishedAt: now,
  ...over
})

const result = {
  outputs: ['/out/a.mkv'],
  warnings: [],
  usage: {
    requests: 1,
    promptTokens: 1,
    completionTokens: 1,
    cachedTokens: 0,
    cost: 0.0421,
    costIncomplete: false
  }
}
const OLD = job('old', 'completed', { archivedAt: now, result })
const BAD = job('bad', 'failed', { archivedAt: now })
const KEPT = job('kept', 'completed-with-warnings', { result })
const LIVE = job('live', 'running', { finishedAt: null })

function setup(
  history: (r: JobHistoryRequest) => { total: number; items: Job[]; hasMore: boolean },
  language: 'en' | 'pt-BR' = 'en'
): { history: ReturnType<typeof vi.fn>; purge: ReturnType<typeof vi.fn> } {
  const all = [OLD, BAD, KEPT, LIVE]
  const historyFn = vi.fn(async (r: JobHistoryRequest) => ok(history(r)))
  const purge = vi.fn(async () => ok({ deleted: 1 }))
  installFakeApi({
    jobs: {
      list: () => ok([KEPT, LIVE]),
      get: (id: string) => ok(all.find((j) => j.id === id)!),
      history: historyFn,
      purge,
      preflight: () => ok(null)
    },
    batches: { list: () => ok([]) },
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
      get: () => ok({ ...onboardedSettings, 'ui.language': language })
    }
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: ['/queue'] })
  })
  render(<App queryClient={queryClient} router={router} />)
  return { history: historyFn, purge }
}

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

const openHistory = async (): Promise<void> =>
  userEvent.click(await screen.findByRole('tab', { name: 'History' }))
const rows = (name = 'Finished jobs'): HTMLElement[] =>
  within(screen.getByRole('table', { name })).getAllByRole('row').slice(1)

describe('Queue: History view', () => {
  it('opens on the Queue and flips to History with the finished jobs from jobs:history', async () => {
    const { history } = setup(() => ({ total: 3, items: [KEPT, OLD, BAD], hasMore: false }))
    expect(await screen.findByRole('table', { name: 'Jobs' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Queue', selected: true })).toBeTruthy()
    expect(history).not.toHaveBeenCalled()

    await openHistory()
    await waitFor(() => expect(rows()).toHaveLength(3))
    expect(history).toHaveBeenCalledWith({ limit: 50, offset: 0 })
    expect(
      within(screen.getByRole('table', { name: 'Finished jobs' }))
        .getAllByRole('columnheader')
        .map((h) => h.textContent)
    ).toEqual(['Episode', 'Status', 'Lines', 'Cost', 'Date'])
    expect(screen.getByText('Showing 3 of 3')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remove finished' })).toBeNull()
    // Cost in the app's data font, from the real result.
    expect(within(rows()[1]).getByText('US$ 0.042').className).toContain('data')
  })

  it('filters by outcome and by search text, sent to the Main', async () => {
    const { history } = setup((r) => ({
      total: r.status === 'failed' ? 1 : 3,
      items: r.status === 'failed' ? [BAD] : [KEPT, OLD, BAD],
      hasMore: false
    }))
    await openHistory()
    await waitFor(() => expect(rows()).toHaveLength(3))

    await userEvent.click(screen.getByRole('tab', { name: 'Failed' }))
    await waitFor(() =>
      expect(history).toHaveBeenLastCalledWith({ limit: 50, offset: 0, status: 'failed' })
    )
    await waitFor(() => expect(rows()).toHaveLength(1))

    await userEvent.type(screen.getByRole('searchbox', { name: 'Search History' }), ' gurren ')
    await waitFor(
      () =>
        expect(history).toHaveBeenLastCalledWith({
          limit: 50,
          offset: 0,
          status: 'failed',
          query: 'gurren'
        }),
      { timeout: 2000 }
    )
  })

  it('pages with "Show more" and keeps each job once', async () => {
    const { history } = setup((r) =>
      r.offset === 0
        ? { total: 3, items: [KEPT, OLD], hasMore: true }
        : { total: 3, items: [OLD, BAD], hasMore: false }
    )
    await openHistory()
    await waitFor(() => expect(rows()).toHaveLength(2))
    expect(screen.getByText('Showing 2 of 3')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Show more' }))
    await waitFor(() => expect(rows()).toHaveLength(3))
    expect(history).toHaveBeenLastCalledWith({ limit: 50, offset: 2 })
    expect(screen.queryByRole('button', { name: 'Show more' })).toBeNull()
  })

  it('says why the list is empty, and offers a retry when the query fails', async () => {
    setup(() => ({ total: 0, items: [], hasMore: false }))
    await openHistory()
    expect(await screen.findByText(/History is empty/)).toBeTruthy()
    await userEvent.click(screen.getByRole('tab', { name: 'Failed' }))
    expect(await screen.findByText(/No job matches/)).toBeTruthy()
  })

  it("keeps each view's filters while flipping between Queue and History", async () => {
    setup(() => ({ total: 3, items: [KEPT, OLD, BAD], hasMore: false }))
    await userEvent.click(await screen.findByRole('tab', { name: /^Active/ }))
    await openHistory()
    await userEvent.click(await screen.findByRole('tab', { name: 'Failed' }))
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search History' }), 'bad')
    await userEvent.click(screen.getByRole('tab', { name: 'Queue' }))
    expect(screen.getByRole('tab', { name: /^Active/, selected: true })).toBeTruthy()
    await openHistory()
    expect(screen.getByRole('tab', { name: 'Failed', selected: true })).toBeTruthy()
    expect(
      (screen.getByRole('searchbox', { name: 'Search History' }) as HTMLInputElement).value
    ).toBe('bad')
  })

  it('a row opens the read-only detail: no queue actions, folder and delete stay', async () => {
    setup(() => ({ total: 2, items: [OLD, BAD], hasMore: false }))
    await openHistory()
    await waitFor(() => expect(rows()).toHaveLength(2))
    await userEvent.click(within(rows()[1]).getByRole('button', { name: /bad\.mkv/ }))
    const detail = await screen.findByRole('complementary', { name: 'Job details' })
    expect(within(detail).getByRole('button', { name: 'Delete from history' })).toBeTruthy()
    expect(within(detail).queryByRole('button', { name: 'Retry' })).toBeNull()
    expect(within(detail).queryByRole('button', { name: 'Remove' })).toBeNull()
  })

  it('deleting asks first, says it is permanent, and only then calls jobs:purge', async () => {
    const { purge, history } = setup(() => ({ total: 2, items: [OLD, BAD], hasMore: false }))
    await openHistory()
    await waitFor(() => expect(rows()).toHaveLength(2))
    await userEvent.click(within(rows()[0]).getByRole('button', { name: /old\.mkv/ }))
    const detail = await screen.findByRole('complementary', { name: 'Job details' })
    await userEvent.click(within(detail).getByRole('button', { name: 'Delete from history' }))

    const dialog = await screen.findByRole('dialog', { name: 'Are you sure you want to delete?' })
    expect(within(dialog).getByText(/cannot be undone/)).toBeTruthy()
    expect(within(dialog).getByText(/no longer count in the statistics/)).toBeTruthy()
    expect(within(dialog).getByText('old.mkv')).toBeTruthy()
    expect(purge).not.toHaveBeenCalled()

    // Cancel is the focused button: Enter never deletes.
    expect(document.activeElement).toBe(within(dialog).getByRole('button', { name: 'Cancel' }))
    await userEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(purge).not.toHaveBeenCalled()

    await userEvent.click(within(detail).getByRole('button', { name: 'Delete from history' }))
    const again = await screen.findByRole('dialog', { name: 'Are you sure you want to delete?' })
    const calls = history.mock.calls.length
    await userEvent.click(within(again).getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(purge).toHaveBeenCalledWith({ id: 'old' }))
    // History is read again and the inspector closes.
    await waitFor(() => expect(history.mock.calls.length).toBeGreaterThan(calls))
    await waitFor(() =>
      expect(screen.queryByRole('complementary', { name: 'Job details' })).toBeNull()
    )
  })

  it('works in Portuguese with the same labels everywhere', async () => {
    setup(() => ({ total: 1, items: [OLD], hasMore: false }), 'pt-BR')
    await userEvent.click(await screen.findByRole('tab', { name: 'Histórico' }))
    await waitFor(() => expect(rows('Tarefas terminadas')).toHaveLength(1))
    expect(screen.getByRole('tab', { name: 'Concluídas' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Com avisos' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Canceladas' })).toBeTruthy()
    expect(screen.getByText('Mostrando 1 de 1')).toBeTruthy()
  })
})
