// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Job, LogEntry, LogTailQuery } from '@shared/ipc-contract'
import { App } from '@renderer/app/app'
import { createAppRouter } from '@renderer/app/router'
import { i18n } from '@renderer/i18n'
import { markWebApp, resetRuntime } from '@renderer/lib/runtime'
import { installFakeApi, ok, type FakeApi } from '@renderer/test/fake-api'
import { onboardedSettings } from '@renderer/test/fixtures'
import { authSession } from '@renderer/web/auth'

const line = (msg: string, over: Partial<LogEntry> = {}): LogEntry => ({
  time: '2026-11-19T10:00:00.000Z',
  level: 'info',
  scope: 'jobs',
  msg,
  ...over
})

const TAIL = [
  line('app started', { scope: 'app' }),
  line('verbose thing', { level: 'debug' }),
  line('chat failed kind=rate-limit', { level: 'warn', scope: 'llm', jobId: 'job-1234567890' }),
  line('mkvmerge exited 2', { level: 'error', scope: 'sidecar', detail: 'stderr: bad track' })
]

const JOB_ID = 'job-1234567890'
const job = (id: string, source: string): Job => ({
  id,
  kind: 'translate',
  batchId: null,
  status: 'completed',
  step: null,
  source,
  progress: { step: null },
  result: null,
  error: null,
  attempt: 1,
  createdAt: '',
  updatedAt: '',
  startedAt: null,
  finishedAt: null
})
/** Lines of an old job: not in the global tail, only what `logs:tail({ jobId })` returns. */
const JOB_TAIL = [
  line('job started', { jobId: JOB_ID }),
  line('chat ok chunk=1', { level: 'debug', scope: 'llm', jobId: JOB_ID }),
  line('mkvextract stderr', { level: 'warn', scope: 'sidecar', jobId: JOB_ID })
]

function setup(
  path = '/logs',
  opts: { jobTail?: LogEntry[]; source?: string } = {}
): {
  fake: FakeApi
  watch: ReturnType<typeof vi.fn>
  tail: ReturnType<typeof vi.fn>
  exp: ReturnType<typeof vi.fn>
} {
  const watch = vi.fn(async (on: boolean) => ({ ok: true as const, data: { watching: on } }))
  const tail = vi.fn((q?: LogTailQuery) =>
    ok({ entries: q?.jobId ? (opts.jobTail ?? JOB_TAIL) : TAIL, complete: null })
  )
  const exp = vi.fn(async () => ok({ path: 'bakasub-logs-2026-12-02.log' }))
  const fake = installFakeApi({
    jobs: {
      list: () => ok([]),
      get: (id: string) =>
        opts.source
          ? ok(job(id, opts.source))
          : Promise.resolve({
              ok: false as const,
              error: { code: 'JOB_NOT_FOUND', message: 'gone' }
            })
    },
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
    },
    logs: { tail, watch, export: exp }
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: [path] })
  })
  render(<App queryClient={queryClient} router={router} />)
  return { fake, watch, tail, exp }
}

// jsdom has no layout. A 600 px log box, 24 px rows, and a scroll height that follows the list, so
// the virtualizer renders a window of rows and following the end can be checked.
const BOX_PX = 600
const ROW_PX = 24
beforeEach(() => {
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(BOX_PX)
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(ROW_PX)
  vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockImplementation(function (this: Element) {
    const list = this.querySelector(':scope > ul') as HTMLElement | null
    return list ? Number.parseFloat(list.style.height) || 0 : 0
  })
})

afterEach(() => {
  vi.restoreAllMocks()
  cleanup()
  resetRuntime()
  authSession.reset('unknown')
})

describe('Logs', () => {
  it('shows info and above by default, with details and a link to the job', async () => {
    setup()
    const log = await screen.findByRole('log')
    expect(await within(log).findByText('app started')).toBeTruthy()
    expect(within(log).queryByText('verbose thing')).toBeNull()
    expect(within(log).queryByText('stderr: bad track')).toBeNull()
    await userEvent.click(within(log).getByRole('button', { name: 'Details' }))
    expect(within(log).getByText('stderr: bad track')).toBeTruthy()
    expect(within(log).getByRole('link', { name: 'Job job-1234' })).toBeTruthy()
  })

  it('timestamps follow the app language, not the OS locale', async () => {
    const spy = vi.spyOn(Date.prototype, 'toLocaleTimeString')
    setup()
    await screen.findByRole('log')
    await act(() => i18n.changeLanguage('pt-BR'))
    expect(spy.mock.calls.at(-1)?.[0]).toBe('pt-BR')
    await act(() => i18n.changeLanguage('en'))
    expect(spy.mock.calls.at(-1)?.[0]).toBe('en')
  })

  it('live lines arrive while the screen is open; leaving stops the feed', async () => {
    const { fake, watch } = setup()
    await screen.findByText('app started')
    expect(watch).toHaveBeenCalledWith(true)
    act(() => fake.emit('logs:entry', [line('new line arrived')]))
    expect(await screen.findByText('new line arrived')).toBeTruthy()
    await userEvent.click(screen.getByRole('link', { name: 'Settings' }))
    expect(watch).toHaveBeenLastCalledWith(false)
  })

  it('?job= loads the job from every rotated file, not from the global tail', async () => {
    const { tail } = setup(`/logs?job=${JOB_ID}`)
    const log = await screen.findByRole('log')
    // `mkvextract stderr` is not in the last 1000 global lines (TAIL); it only comes from the job query.
    expect(await within(log).findByText('mkvextract stderr')).toBeTruthy()
    expect(within(log).queryByText('app started')).toBeNull()
    expect(tail).toHaveBeenCalledWith({ jobId: JOB_ID, limit: 2000, minLevel: 'debug' })
    expect(tail).not.toHaveBeenCalledWith(expect.not.objectContaining({ jobId: JOB_ID }))
    expect(screen.getByText('Only job: job-1234')).toBeTruthy()
  })

  it('a job with no warnings opens on every line, not on an empty list', async () => {
    setup(`/logs?job=${JOB_ID}`, {
      jobTail: [
        line('translating in 4 lanes', { scope: 'llm', jobId: JOB_ID }),
        line('chat ok chunk=1', { scope: 'llm', jobId: JOB_ID })
      ]
    })
    const log = await screen.findByRole('log')
    expect(await within(log).findByText('translating in 4 lanes')).toBeTruthy()
    expect(within(log).getByText('chat ok chunk=1')).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Level' }).textContent).not.toBe(
      'Warnings and errors'
    )
  })

  it('level and area filters work inside the job filter', async () => {
    setup(`/logs?job=${JOB_ID}`)
    const log = await screen.findByRole('log')
    // Opened for a job: warnings and errors of that job first.
    await within(log).findByText('mkvextract stderr')
    expect(within(log).queryByText('job started')).toBeNull()
    expect(within(log).queryByText('chat ok chunk=1')).toBeNull()
    expect(screen.getByRole('combobox', { name: 'Level' }).textContent).toBe('Warnings and errors')

    await userEvent.click(screen.getByRole('combobox', { name: 'Level' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Everything' }))
    expect(within(log).getByText('chat ok chunk=1')).toBeTruthy()
    expect(within(log).getByText('job started')).toBeTruthy()

    await userEvent.click(screen.getByRole('combobox', { name: 'Area' }))
    await userEvent.click(await screen.findByRole('option', { name: 'sidecar' }))
    expect(within(log).getByText('mkvextract stderr')).toBeTruthy()
    expect(within(log).queryByText('job started')).toBeNull()
    expect(within(log).queryByText('chat ok chunk=1')).toBeNull()
  })

  it('live lines of other jobs stay out of the job view', async () => {
    const { fake } = setup(`/logs?job=${JOB_ID}`)
    const log = await screen.findByRole('log')
    await within(log).findByText('mkvextract stderr')
    act(() =>
      fake.emit('logs:entry', [
        line('other job line', { level: 'warn', jobId: 'job-other' }),
        line('this job line', { level: 'warn', time: '2026-11-19T10:00:05.000Z', jobId: JOB_ID })
      ])
    )
    expect(await within(log).findByText('this job line')).toBeTruthy()
    expect(within(log).queryByText('other job line')).toBeNull()
    expect(screen.getByText('2 of 4 lines')).toBeTruthy()
  })

  it('clearing the job filter goes back to the general tail and keeps the live feed', async () => {
    const { fake, watch, tail } = setup(`/logs?job=${JOB_ID}`)
    await screen.findByText('mkvextract stderr')
    await userEvent.click(screen.getByRole('button', { name: 'Show all jobs' }))
    const log = screen.getByRole('log')
    expect(await within(log).findByText('mkvmerge exited 2')).toBeTruthy()
    expect(within(log).queryByText('mkvextract stderr')).toBeNull()
    expect(tail).toHaveBeenLastCalledWith({ limit: 1000, minLevel: 'debug' })
    expect(watch).not.toHaveBeenCalledWith(false)
    act(() =>
      fake.emit('logs:entry', [line('after clearing', { level: 'warn', jobId: 'job-other' })])
    )
    expect(await within(log).findByText('after clearing')).toBeTruthy()
  })

  it('a job without log lines says so (not "loading", not "no match")', async () => {
    setup(`/logs?job=${JOB_ID}`, { jobTail: [] })
    expect(await screen.findByText(/No log lines for this job/)).toBeTruthy()
    expect(screen.queryByText('Reading the log…')).toBeNull()
    expect(screen.queryByText('No log lines match the filters.')).toBeNull()
  })

  it('names the job by its file while the job still exists', async () => {
    setup(`/logs?job=${JOB_ID}`, { source: '[Group] Show - 01.mkv' })
    expect(await screen.findByText('Only job: [Group] Show - 01.mkv')).toBeTruthy()
  })

  it('web mode: hides Open log folder but keeps Export logs working', async () => {
    markWebApp()
    authSession.reset('authenticated')
    const { exp } = setup()
    await screen.findByText('app started')
    expect(screen.queryByRole('button', { name: 'Open log folder' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Export logs' }))
    expect(exp).toHaveBeenCalledTimes(1)
    expect(await screen.findByText('Logs exported.')).toBeTruthy()
  })

  it('uses responsive filter selects, wrapped log rows and compact mobile detail padding', async () => {
    setup()
    const log = await screen.findByRole('log')
    await within(log).findByText('mkvmerge exited 2')

    const levelSelect = screen.getByRole('combobox', { name: 'Level' })
    expect(levelSelect.className).toContain('w-full')
    expect(levelSelect.className).toContain('sm:w-48')

    const scopeSelect = screen.getByRole('combobox', { name: 'Area' })
    expect(scopeSelect.className).toContain('w-full')
    expect(scopeSelect.className).toContain('sm:w-40')

    const msgSpan = within(log).getByText('mkvmerge exited 2')
    expect(msgSpan.className).toContain('basis-full')
    expect(msgSpan.className).toContain('sm:basis-0')
    expect(msgSpan.parentElement?.className).toContain('flex-wrap')

    const disclosure = within(log).getByRole('button', { name: 'Details' }).parentElement!
    expect(disclosure.className).toContain('pl-2')
    expect(disclosure.className).toContain('sm:pl-[8.5rem]')
  })

  it('never scrolls the log sideways: long tokens wrap and following the tail is vertical only', async () => {
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView')
    const { fake } = setup()
    const log = await screen.findByRole('log')
    await within(log).findByText('mkvmerge exited 2')

    expect(log.className).toContain('overflow-x-hidden')
    expect(log.className).toContain('min-w-0')
    expect(log.querySelector('ul')?.className).toContain('min-w-0')
    const row = within(log).getByText('mkvmerge exited 2').closest('li')!
    expect(row.className).toContain('grid-cols-1')
    expect(within(log).getByText('mkvmerge exited 2').className).toContain(
      '[overflow-wrap:anywhere]'
    )
    await userEvent.click(within(row).getByRole('button', { name: 'Details' }))
    const pre = log.querySelector('pre')!
    expect(pre.className).toContain('[overflow-wrap:anywhere]')
    expect(pre.className).toContain('max-w-full')

    act(() => fake.emit('logs:entry', [line('new line arrived')]))
    await within(log).findByText('new line arrived')
    expect(scrollIntoView).not.toHaveBeenCalled()
    expect(log.scrollLeft).toBe(0)
    scrollIntoView.mockRestore()
  })

  it('2,000 debug lines keep a small DOM; a new line does not remount the rows on screen', async () => {
    const many = Array.from({ length: 2000 }, (_, i) =>
      line(`bulk line ${i}`, { level: 'debug', time: `2026-11-19T10:00:00.${i}Z` })
    )
    const tail = vi.fn(() => ok({ entries: many, complete: null }))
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
        apiKeyStatus: () => ok({ present: true, protection: 'os' as const }),
        get: () => ok(onboardedSettings)
      },
      logs: {
        tail,
        watch: vi.fn(async (on: boolean) => ({ ok: true as const, data: { watching: on } }))
      }
    })
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
    const router = createAppRouter({
      queryClient,
      history: createMemoryHistory({ initialEntries: ['/logs'] })
    })
    render(<App queryClient={queryClient} router={router} />)
    const log = await screen.findByRole('log')
    await userEvent.click(screen.getByRole('combobox', { name: 'Level' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Everything' }))

    // Follows the end: the last line is on screen, and only a window of rows is in the DOM. jsdom
    // does not fire `scroll` for a programmatic scroll the way a browser does.
    await within(log).findByText('bulk line 0')
    fireEvent.scroll(log)
    const last = await within(log).findByText('bulk line 1999')
    expect(log.querySelectorAll('li').length).toBeLessThan(60)
    expect(within(log).queryByText('bulk line 0')).toBeNull()
    const row = last.closest('li')

    act(() => fake.emit('logs:entry', [line('one more', { level: 'debug' })]))
    expect(await within(log).findByText('one more')).toBeTruthy()
    expect(within(log).getByText('bulk line 1999').closest('li')).toBe(row)
    expect(screen.getByText('2,000 of 2,000 lines')).toBeTruthy()
  })

  it('scrolling up stops following and shows "Jump to the end", which follows again', async () => {
    const { fake } = setup()
    const log = await screen.findByRole('log')
    await within(log).findByText('mkvmerge exited 2')
    expect(screen.queryByRole('button', { name: 'Jump to the end' })).toBeNull()

    log.scrollTop = 0
    fireEvent.scroll(log)
    // The box is taller than the list here, so the reader is always "at the end": grow the list.
    act(() =>
      fake.emit(
        'logs:entry',
        Array.from({ length: 60 }, (_, i) => line(`more ${i}`))
      )
    )
    await within(log).findByText('more 59')
    log.scrollTop = 0
    fireEvent.scroll(log)
    const jump = await screen.findByRole('button', { name: 'Jump to the end' })

    // New lines while scrolled up do not pull the view down.
    act(() => fake.emit('logs:entry', [line('while reading')]))
    expect(log.scrollTop).toBe(0)

    await userEvent.click(jump)
    expect(log.scrollTop).toBe(log.scrollHeight)
    expect(screen.queryByRole('button', { name: 'Jump to the end' })).toBeNull()
  })

  it('search filters by message, level and area and keeps the other filters', async () => {
    setup()
    const log = await screen.findByRole('log')
    await within(log).findByText('mkvmerge exited 2')
    const search = screen.getByRole('searchbox', { name: 'Search' })

    await userEvent.type(search, 'MKVMERGE')
    expect(await screen.findByText('1 of 4 lines')).toBeTruthy()
    expect(within(log).queryByText('app started')).toBeNull()

    await userEvent.clear(search)
    await userEvent.type(search, 'warn')
    expect(await within(log).findByText('chat failed kind=rate-limit')).toBeTruthy()
    expect(within(log).queryByText('mkvmerge exited 2')).toBeNull()

    await userEvent.clear(search)
    await userEvent.type(search, 'app')
    expect(await within(log).findByText('app started')).toBeTruthy()
    expect(within(log).queryByText('chat failed kind=rate-limit')).toBeNull()

    // "Info and above" still hides the debug line that matches the text.
    await userEvent.clear(search)
    await userEvent.type(search, 'verbose')
    expect(await screen.findByText('No log lines match the filters.')).toBeTruthy()
  })
})
