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
  it('a job waiting for its turn to extract shows as queued', () => {
    render(
      <JobProgress
        job={{
          ...job,
          step: 'extract',
          progress: { step: 'extract', queued: true }
        }}
      />
    )
    expect(screen.getByText('Waiting in the queue')).toBeTruthy()
    expect(screen.queryByText('Extracting the subtitle')).toBeNull()
  })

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

  const at = (isoStart: string, ms: number): number => Date.parse(isoStart) + ms

  it('says the lines and the time left, with no parts or parallel lanes', () => {
    const running: Job = {
      ...job,
      startedAt: '2026-12-01T10:00:00.000Z',
      progress: {
        step: 'translate',
        translation: {
          done: 621,
          total: 635,
          cached: 100,
          chunk: { completed: 5, count: 8, inFlight: 3 }
        },
        cost: 0.012
      }
    }
    // 521 lines in 10 min: the 14 left take about 16 s, under a minute.
    render(<JobProgress job={running} now={at(running.startedAt!, 600_000)} />)
    expect(screen.getByText('621 of 635 lines · under 1 min')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/part|parallel|in progress/)
    expect(screen.getAllByRole('progressbar')).toHaveLength(1)
  })

  it('rounds the time left to minutes', () => {
    const running: Job = {
      ...job,
      startedAt: '2026-12-01T10:00:00.000Z',
      progress: { step: 'translate', translation: { done: 300, total: 635, cached: 0 } }
    }
    // 300 lines in 5 min: the other 335 take about 5 min 35 s.
    render(<JobProgress job={running} now={at(running.startedAt!, 300_000)} />)
    expect(screen.getByText('300 of 635 lines · about 6 min')).toBeTruthy()
  })

  it('shows no estimate before there is a pace to go on', () => {
    const early: Job = {
      ...job,
      startedAt: '2026-12-01T10:00:00.000Z',
      progress: { step: 'translate', translation: { done: 1001, total: 1200, cached: 1001 } }
    }
    render(<JobProgress job={early} now={at(early.startedAt!, 60_000)} />)
    expect(screen.getByText('1,001 of 1,200 lines')).toBeTruthy()
  })

  it('a queued job shows no estimate', () => {
    const queued: Job = { ...job, status: 'queued', startedAt: '2026-12-01T10:00:00.000Z' }
    render(<JobProgress job={queued} now={at(queued.startedAt!, 600_000)} />)
    expect(screen.getByText('Waiting in the queue')).toBeTruthy()
    expect(screen.queryByText(/about|under 1 min/)).toBeNull()
  })

  it('the estimate follows the app language', async () => {
    await i18n.changeLanguage('pt-BR')
    const running: Job = {
      ...job,
      startedAt: '2026-12-01T10:00:00.000Z',
      progress: { step: 'translate', translation: { done: 300, total: 635, cached: 0 } }
    }
    render(<JobProgress job={running} now={at(running.startedAt!, 300_000)} />)
    expect(screen.getByText('300 de 635 falas · cerca de 6 min')).toBeTruthy()
  })

  // The Main still sends the lane map; the bar ignores it and stays one continuous fill.
  const timeline = {
    total: 635,
    cached: [[500, 600]] as [number, number][],
    translated: [
      [0, 200],
      [300, 421]
    ] as [number, number][],
    failed: [],
    active: [
      [200, 220],
      [421, 440]
    ] as [number, number][],
    lanes: [
      [0, 300],
      [300, 635]
    ] as [number, number][]
  }

  it('while translating, the bar is one continuous fill of done / total', () => {
    const running: Job = {
      ...job,
      progress: {
        step: 'translate',
        translation: {
          done: 421,
          total: 635,
          cached: 100,
          chunk: { completed: 5, count: 8, inFlight: 2 },
          timeline
        },
        cost: 0.012
      }
    }
    const { container } = render(<JobProgress job={running} />)
    const bars = screen.getAllByRole('progressbar')
    expect(bars).toHaveLength(1)
    const bar = screen.getByRole('progressbar', { name: 'Translation progress' })
    expect(bar.getAttribute('aria-valuetext')).toBe('421 of 635 lines')
    expect(bar.getAttribute('aria-valuenow')).toBe('66')
    // One indicator, no lanes, cuts or segments.
    expect(bar.children).toHaveLength(1)
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('66%')
    expect(container.querySelector('[data-layer]')).toBeNull()
    expect(screen.getByText('421 of 635 lines')).toBeTruthy()
    expect(screen.getByText('100 from the cache')).toBeTruthy()
    expect(screen.getByText('US$ 0.012 so far')).toBeTruthy()
    expect(document.body.textContent).not.toMatch(/part|parallel|in progress/i)
  })

  it('the accessible label follows the app language', async () => {
    await i18n.changeLanguage('pt-BR')
    const running: Job = {
      ...job,
      progress: { step: 'translate', translation: { done: 421, total: 635, cached: 0, timeline } }
    }
    render(<JobProgress job={running} />)
    const bar = screen.getByRole('progressbar', { name: 'Andamento da tradução' })
    expect(bar.getAttribute('aria-valuetext')).toBe('421 de 635 falas')
    expect(document.body.textContent).not.toMatch(/parte|paralelo|trecho/i)
  })

  it('a queued job shows an empty bar', () => {
    const queued: Job = {
      ...job,
      status: 'queued',
      progress: { step: null, translation: { done: 0, total: 635, cached: 0, timeline } }
    }
    render(<JobProgress job={queued} />)
    const bars = screen.getAllByRole('progressbar')
    expect(bars).toHaveLength(1)
    expect(bars[0].getAttribute('aria-valuenow')).toBe('0')
  })
})
