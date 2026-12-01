// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { i18n } from '@renderer/i18n'
import type { Job } from '@shared/ipc-contract'
import { JobProgress } from './job-progress'

afterEach(async () => {
  cleanup()
  await i18n.changeLanguage('en')
})

const job: Job = {
  id: 'j1',
  kind: 'translate',
  batchId: null,
  status: 'running',
  step: 'translate',
  source: 'ep.srt',
  progress: {
    step: 'translate',
    translation: { done: 1058, total: 1200, cached: 1001 },
    cost: 0.012
  },
  result: null,
  error: null,
  attempt: 1,
  createdAt: '',
  updatedAt: '',
  startedAt: null,
  finishedAt: null
}

describe('JobProgress', () => {
  it('uses the line names of the review', () => {
    render(<JobProgress job={job} />)
    expect(screen.getByText('1,058 of 1,200 lines')).toBeTruthy()
    expect(screen.getByText('1,001 from the cache')).toBeTruthy()
    expect(screen.getByText('US$ 0.012 so far')).toBeTruthy()
  })

  it('numbers and money follow the app language', async () => {
    await i18n.changeLanguage('pt-BR')
    render(<JobProgress job={job} />)
    expect(screen.getByText('1.058 de 1.200 falas')).toBeTruthy()
    expect(screen.getByText('1.001 do cache')).toBeTruthy()
    expect(screen.getByText(/US\$ 0,012/)).toBeTruthy()
  })
})
