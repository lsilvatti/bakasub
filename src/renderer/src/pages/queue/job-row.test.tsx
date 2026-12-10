// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import '@renderer/i18n'
import type { Job } from '@shared/ipc-contract'
import { JobRow } from './job-row'

const job = (over: Partial<Job> = {}): Job => ({
  id: 'j1',
  kind: 'pipeline',
  batchId: null,
  status: 'awaiting-confirmation',
  step: null,
  source: 'Frieren - 05.mkv',
  progress: { step: null },
  result: null,
  error: null,
  attempt: 1,
  createdAt: '2026-11-20T10:00:00.000Z',
  updatedAt: '2026-11-20T10:00:00.000Z',
  startedAt: '2026-11-20T10:00:00.000Z',
  finishedAt: '2026-11-20T10:03:05.000Z',
  ...over
})

const row = (j: Job, mode?: 'queue' | 'history'): void => {
  render(
    <table>
      <tbody>
        <JobRow job={j} selected={false} onSelect={vi.fn()} mode={mode} />
      </tbody>
    </table>
  )
}

afterEach(cleanup)

describe('JobRow modes', () => {
  it('queue: offers "See cost" while the job waits for confirmation', () => {
    row(job())
    expect(screen.getByRole('button', { name: 'See cost' })).toBeTruthy()
    expect(screen.queryByText('3:05')).toBeTruthy()
  })

  it('history: no "See cost", and the last cell is the end date over the duration', () => {
    row(job({ status: 'completed' }), 'history')
    expect(screen.queryByRole('button', { name: 'See cost' })).toBeNull()
    const date = new Intl.DateTimeFormat('en', { dateStyle: 'short', timeStyle: 'short' }).format(
      new Date('2026-11-20T10:03:05.000Z')
    )
    expect(screen.getByText(date)).toBeTruthy()
    expect(screen.getByText('3:05')).toBeTruthy()
  })
})
