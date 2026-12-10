// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '@renderer/i18n'
import type {
  Job,
  JobLogExcerpt,
  LogEntry,
  LogExportQuery,
  LogTailQuery,
  LogTailResult
} from '@shared/ipc-contract'
import { installFakeApi, ok } from '@renderer/test/fake-api'
import { JobLogs } from './job-logs'

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>
}))
// jsdom has no layout: the virtual list would render no rows.
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 30,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, i) => ({ key: i, index: i, start: i * 30 })),
    measureElement: () => undefined
  })
}))

const entry = (msg: string, over: Partial<LogEntry> = {}): LogEntry => ({
  time: '2026-11-19T10:00:00.000Z',
  level: 'warn',
  scope: 'llm',
  msg,
  jobId: 'j1',
  ...over
})

const job = (logExcerpt?: JobLogExcerpt): Job => ({
  id: 'j1',
  kind: 'translate',
  batchId: null,
  status: 'completed-with-warnings',
  step: null,
  source: 'Frieren - 05.mkv',
  progress: { step: null },
  result: logExcerpt
    ? ({ outputs: [], warnings: [], logExcerpt } as unknown as Job['result'])
    : null,
  error: null,
  attempt: 1,
  createdAt: '',
  updatedAt: '',
  startedAt: null,
  finishedAt: null
})

let tail: ReturnType<typeof vi.fn<(q?: LogTailQuery) => ReturnType<typeof ok<LogTailResult>>>>
let exportLogs: ReturnType<
  typeof vi.fn<(q?: LogExportQuery) => ReturnType<typeof ok<{ path: string | null }>>>
>
const setup = (result: LogTailResult, j: Job): void => {
  tail = vi.fn((q?: LogTailQuery) => (void q, ok(result)))
  exportLogs = vi.fn((q?: LogExportQuery) => (void q, ok({ path: '/tmp/x.log' })))
  installFakeApi({ logs: { tail, export: exportLogs } })
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <JobLogs job={j} />
    </QueryClientProvider>
  )
}
const open = (): Promise<void> => userEvent.click(screen.getByRole('button', { name: 'Task logs' }))

beforeEach(() => vi.clearAllMocks())
afterEach(cleanup)

describe('JobLogs', () => {
  it('reads nothing until opened, then shows the job warnings in the log rows', async () => {
    setup(
      { entries: [entry('rate limited'), entry('bad json', { level: 'error' })], complete: true },
      job()
    )
    expect(tail).not.toHaveBeenCalled()
    await open()
    expect(await screen.findByText('rate limited')).toBeTruthy()
    expect(screen.getByText('bad json')).toBeTruthy()
    expect(tail).toHaveBeenCalledWith(expect.objectContaining({ jobId: 'j1', minLevel: 'warn' }))
  })

  it('switches to everything and exports this job only', async () => {
    setup({ entries: [entry('x')], complete: true }, job())
    await open()
    await screen.findByText('x')
    await userEvent.click(screen.getByRole('combobox', { name: 'Level' }))
    await userEvent.click(await screen.findByRole('option', { name: 'Everything' }))
    await waitFor(() =>
      expect(tail).toHaveBeenLastCalledWith(expect.objectContaining({ minLevel: 'debug' }))
    )
    await userEvent.click(screen.getByRole('button', { name: "Export this job's logs" }))
    expect(exportLogs).toHaveBeenCalledWith({ jobId: 'j1' })
  })

  it('says it is empty instead of showing a blank box', async () => {
    setup({ entries: [], complete: true }, job())
    await open()
    expect(await screen.findByText('No warnings or errors in this job.')).toBeTruthy()
  })

  it('explains discarded logs and shows the saved summary', async () => {
    const saved = JSON.stringify(entry('saved warning'))
    setup({ entries: [], complete: false }, job({ lines: [saved], truncated: false }))
    await open()
    expect(
      await screen.findByText(
        /The full log of this job was removed to save space\. Only its warnings/
      )
    ).toBeTruthy()
    expect(screen.getByText('saved warning')).toBeTruthy()
  })

  it('explains discarded logs without a summary: no warnings or errors', async () => {
    setup({ entries: [], complete: false }, job())
    await open()
    expect(
      await screen.findByText(/removed to save space\. It had no warnings or errors\./)
    ).toBeTruthy()
    expect(screen.queryByRole('log')).toBeNull()
  })
})
