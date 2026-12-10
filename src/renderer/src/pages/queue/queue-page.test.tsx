// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Job } from '@shared/ipc-contract'
import { App } from '@renderer/app/app'
import { createAppRouter } from '@renderer/app/router'
import { cooldownUntil, sessionCost } from '@renderer/data/jobs'
import { installFakeApi, ok } from '@renderer/test/fake-api'
import { onboardedSettings } from '@renderer/test/fixtures'

const now = new Date().toISOString()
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
  createdAt: now,
  updatedAt: now,
  startedAt: null,
  finishedAt: null,
  ...over
})

const JOBS: Job[] = [
  job('run', 'running', {
    step: 'translate',
    progress: {
      step: 'translate',
      translation: { done: 10, total: 100, cached: 0 },
      cost: 0.01,
      waiting: { reason: 'cooldown', untilMs: Date.now() + 20_000 }
    }
  }),
  job('daily', 'failed', {
    error: { code: 'LLM_DAILY_LIMIT', message: 'free-models-per-day (resets at …)' }
  }),
  job('done', 'completed', {
    result: {
      outputs: ['/out/done.pt-BR.mkv'],
      warnings: [],
      usage: {
        requests: 9,
        promptTokens: 1,
        completionTokens: 1,
        cachedTokens: 0,
        cost: 0.04,
        costIncomplete: false
      }
    }
  }),
  job('cut', 'interrupted'),
  job('ask', 'awaiting-confirmation')
]

const BATCH = {
  id: 'B',
  name: 'Gurren Lagann',
  kind: 'pipeline' as const,
  root: '/anime',
  createdAt: now,
  total: 3,
  counts: {},
  state: 'active' as const
}

function setup(
  path: string,
  extra: Job[] = []
): {
  retry: ReturnType<typeof vi.fn>
  remove: ReturnType<typeof vi.fn>
  clearCompleted: ReturnType<typeof vi.fn>
} {
  const all = [...JOBS, ...extra]
  const byId = new Map(all.map((j) => [j.id, j]))
  const retry = vi.fn(async (id: string) => ({
    ok: true as const,
    data: { ...byId.get(id)!, status: 'queued' as const, error: null }
  }))
  const remove = vi.fn(async () => ({ ok: true as const, data: { removed: true as const } }))
  const clearCompleted = vi.fn(async () => ({ ok: true as const, data: { removed: ['done'] } }))
  installFakeApi({
    jobs: {
      list: () => ok(all),
      get: (id: string) => ok(byId.get(id)!),
      retry,
      remove,
      clearCompleted
    },
    batches: { list: () => ok([BATCH]), get: () => ok(BATCH) },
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
      get: () => ok(onboardedSettings)
    }
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: [path] })
  })
  render(<App queryClient={queryClient} router={router} />)
  return { retry, remove, clearCompleted }
}

afterEach(cleanup)

describe('Queue', () => {
  it('lists jobs as table rows with live state and filters them; "Needs you" counts failures', async () => {
    setup('/queue')
    const table = await screen.findByRole('table', { name: 'Jobs' })
    const rows = (): HTMLElement[] =>
      within(screen.getByRole('table', { name: 'Jobs' }))
        .getAllByRole('row')
        .slice(1)
    expect(rows()).toHaveLength(5)
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((h) => h.textContent)
    ).toEqual(['Episode', 'Status', 'Lines', 'Cost', 'Time'])
    expect(within(table).getByText(/Paused after a rate limit/)).toBeTruthy()
    const tab = screen.getByRole('tab', { name: /Needs you/ })
    expect(tab.textContent).toContain('3')
    await userEvent.click(tab)
    expect(rows()).toHaveLength(3)
    await userEvent.click(screen.getByRole('tab', { name: /^Active/ }))
    expect(within(screen.getByRole('table', { name: 'Jobs' })).getByText('run.mkv')).toBeTruthy()
  })

  it('fills the columns: progress and cost of a running job, "—" for what is unknown', async () => {
    setup('/queue')
    const table = await screen.findByRole('table', { name: 'Jobs' })
    const row = (name: string): HTMLElement =>
      within(table)
        .getAllByRole('row')
        .find((r) => within(r).queryByText(name))!
    const run = within(row('run.mkv')).getAllByRole('cell')
    expect(run[2].textContent).toBe('10/100')
    expect(run[3].textContent).toBe('US$ 0.010')
    expect(within(row('run.mkv')).getByRole('progressbar')).toBeTruthy()
    // Nothing reported for the failed job: no zero, a dash.
    const failed = within(row('daily.mkv')).getAllByRole('cell')
    expect(failed.slice(2).map((c) => c.textContent)).toEqual(['—', '—', '—'])
    const done = within(row('done.mkv')).getAllByRole('cell')
    expect(done[3].textContent).toBe('US$ 0.040')
  })

  it('a job awaiting confirmation offers "See cost" in its row; the detail is a side panel', async () => {
    setup('/queue')
    const table = await screen.findByRole('table', { name: 'Jobs' })
    await userEvent.click(within(table).getByRole('button', { name: 'See cost' }))
    await screen.findByRole('heading', { name: 'ask.mkv' })
    // The table stays in view.
    expect(screen.getByRole('table', { name: 'Jobs' })).toBeTruthy()
    expect(screen.getByRole('complementary', { name: 'Job details' })).toBeTruthy()
    // Beside the detail the list is narrow: the row itself opens the cost, no button.
    expect(
      within(screen.getByRole('table', { name: 'Jobs' })).queryByRole('button', {
        name: 'See cost'
      })
    ).toBeNull()
  })

  it('arrow keys move between rows and Enter opens the job', async () => {
    setup('/queue')
    const table = await screen.findByRole('table', { name: 'Jobs' })
    const first = within(table).getByRole('button', { name: /run\.mkv/ })
    first.focus()
    await userEvent.keyboard('{ArrowDown}')
    expect(document.activeElement).toBe(within(table).getByRole('button', { name: /daily\.mkv/ }))
    await userEvent.keyboard('{Enter}')
    expect(await screen.findByRole('heading', { name: 'daily.mkv' })).toBeTruthy()
  })

  it('?job= opens the inspector; a daily-limit failure explains when it resets and can retry', async () => {
    const { retry } = setup('/queue?job=daily')
    expect(await screen.findByRole('heading', { name: 'daily.mkv' })).toBeTruthy()
    expect(screen.getByText(/reached the daily limit for free models/)).toBeTruthy()
    expect(screen.getByText(/It resets at .* \(00:00 UTC\)/)).toBeTruthy()
    // Said once: the message says what happened, the hint says when.
    expect(screen.getAllByText(/00:00 UTC/)).toHaveLength(1)
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(retry).toHaveBeenCalledWith('daily')
  })

  it('finished jobs show outputs and cost, and can be removed', async () => {
    const { remove } = setup('/queue?job=done')
    expect(await screen.findByText('/out/done.pt-BR.mkv')).toBeTruthy()
    expect(screen.getByText('Cost US$ 0.040')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Remove' }))
    expect(remove).toHaveBeenCalledWith('done')
    expect(await screen.findByText('Select a job to see its details.')).toBeTruthy()
  })

  it('"Remove finished" drops completed jobs and closes the inspector if it showed one', async () => {
    const { clearCompleted } = setup('/queue?job=done')
    expect(await screen.findByText('/out/done.pt-BR.mkv')).toBeTruthy()
    await userEvent.click(screen.getByRole('button', { name: 'Remove finished' }))
    expect(clearCompleted).toHaveBeenCalledOnce()
    expect(await screen.findByText('Select a job to see its details.')).toBeTruthy()
    const table = screen.getByRole('table', { name: 'Jobs' })
    expect(within(table).queryByText('done.mkv')).toBeNull()
    expect(within(table).getAllByRole('row')).toHaveLength(5)
  })

  it('opens the "Remove finished" hint popover on tap without clearing jobs', async () => {
    const { clearCompleted } = setup('/queue')
    await screen.findByRole('table', { name: 'Jobs' })
    await userEvent.click(screen.getByRole('button', { name: 'What is this?' }))
    expect(clearCompleted).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog').textContent).toContain(
      'Takes done and cancelled jobs off the Queue.'
    )
  })

  it('a batch is one row: it opens to its files and "See cost" leads to its cost review', async () => {
    const inBatch = (id: string, status: Job['status']): Job =>
      job(id, status, { batchId: 'B', source: `/anime/${id}.mkv` })
    setup('/queue', [
      inBatch('ep1', 'awaiting-confirmation'),
      inBatch('ep2', 'awaiting-confirmation'),
      inBatch('ep3', 'running')
    ])
    const table = await screen.findByRole('table', { name: 'Jobs' })
    const batch = await within(table).findByRole('button', { name: /Gurren Lagann/ })
    const rows = (): number => within(table).getAllByRole('row').length - 1
    expect(within(table).getByText('2 to confirm')).toBeTruthy()
    // Untouched, the batch opens on the files that need the user only.
    expect(batch.getAttribute('aria-expanded')).toBe('true')
    expect(within(table).getByText('ep1.mkv')).toBeTruthy()
    expect(within(table).queryByText('ep3.mkv')).toBeNull()
    expect(rows()).toBe(5 + 1 + 2 + 1)

    await userEvent.click(within(table).getByRole('button', { name: 'See all 3 files' }))
    expect(within(table).getByText('ep3.mkv')).toBeTruthy()
    expect(rows()).toBe(5 + 1 + 3)

    await userEvent.click(batch)
    expect(batch.getAttribute('aria-expanded')).toBe('false')
    expect(within(table).queryByText('ep1.mkv')).toBeNull()
    expect(rows()).toBe(5 + 1)

    const row = batch.closest('tr')!
    await userEvent.click(within(row).getByRole('link', { name: 'See cost' }))
    // The batch screen of Translate, with its cost review.
    expect(await screen.findByRole('region', { name: 'Batch' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Gurren Lagann' })).toBeTruthy()
    expect(screen.queryByRole('table', { name: 'Jobs' })).toBeNull()
  })

  it('interrupted jobs invite a retry', async () => {
    setup('/queue?job=cut')
    expect(await screen.findByText(/Retrying resumes from the step that stopped/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
  })

  it('status bar shows the lane cooldown and the session cost', async () => {
    setup('/queue')
    const bar = await screen.findByRole('contentinfo')
    expect(await within(bar).findByText(/Rate limited · \d+ s/)).toBeTruthy()
    expect(within(bar).getByText('US$ 0.050 this session')).toBeTruthy()
  })

  it('uses mobile touch targets on filter tabs, hides redundant See cost below @lg, and reduces nested batch indent on narrow screens', async () => {
    const inBatch = (id: string, status: Job['status']): Job =>
      job(id, status, { batchId: 'B', source: `/anime/${id}.mkv` })
    setup('/queue', [
      inBatch('ep1', 'awaiting-confirmation'),
      inBatch('ep2', 'awaiting-confirmation'),
      inBatch('ep3', 'running')
    ])

    const table = await screen.findByRole('table', { name: 'Jobs' })
    for (const tab of screen.getAllByRole('tab')) {
      expect(tab.className).toContain('min-h-9')
      expect(tab.className).toContain('sm:min-h-0')
    }

    const askRow = within(table)
      .getByRole('button', { name: /ask\.mkv/ })
      .closest('tr')!
    const seeCostBtn = within(askRow).getByRole('button', { name: 'See cost' })
    expect(seeCostBtn.className).toContain('hidden')
    expect(seeCostBtn.className).toContain('@lg:inline-flex')

    // Nested batch job row and "See all" row reduce indent on narrow containers (<= 360px)
    const nestedCell = within(table)
      .getByRole('button', { name: /ep1\.mkv/ })
      .closest('td')!
    expect(nestedCell.className).toContain('pl-5')
    expect(nestedCell.className).toContain('@sm:pl-9')

    const showAllCell = within(table)
      .getByRole('button', { name: 'See all 3 files' })
      .closest('td')!
    expect(showAllCell.className).toContain('pl-5')
    expect(showAllCell.className).toContain('@sm:pl-9')

    // Clicking the row itself opens the detail even without the "See cost" button
    await userEvent.click(within(table).getByRole('button', { name: /ask\.mkv/ }))
    expect(await screen.findByRole('heading', { name: 'ask.mkv' })).toBeTruthy()
  })

  it('opens the job detail in a full-height drawer with a touch-sized close button on narrow viewports', async () => {
    const OriginalRO = globalThis.ResizeObserver
    globalThis.ResizeObserver = class {
      private cb: ResizeObserverCallback
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb
      }
      observe(target: Element): void {
        this.cb(
          [{ target, contentRect: { width: 360, height: 640 } } as ResizeObserverEntry],
          this as unknown as ResizeObserver
        )
      }
      unobserve = vi.fn()
      disconnect = vi.fn()
    } as typeof ResizeObserver

    try {
      setup('/queue?job=ask')
      const dialog = await screen.findByRole('dialog', { name: 'Job details' })
      expect(dialog.className).toContain('w-[min(28rem,100vw)]')
      expect(dialog.className).toContain('h-dvh')
      const closeBtn = within(dialog).getByRole('button', { name: 'Close' })
      expect(closeBtn.className).toContain('size-10')
      expect(closeBtn.className).toContain('[@media(pointer:coarse)]:size-10')
    } finally {
      globalThis.ResizeObserver = OriginalRO
    }
  })
})

describe('status helpers', () => {
  it('session cost counts only jobs created since the app opened', () => {
    const old = job('old', 'completed', {
      createdAt: '2020-01-01T00:00:00.000Z',
      progress: { step: null, cost: 5 }
    })
    expect(sessionCost([old, ...JOBS], Date.parse(now))).toBeCloseTo(0.05)
  })
  it('cooldown is the latest future one', () => {
    expect(cooldownUntil(JOBS)).toBe(JOBS[0].progress.waiting!.untilMs)
    expect(cooldownUntil([job('x', 'queued')])).toBeUndefined()
  })
})
