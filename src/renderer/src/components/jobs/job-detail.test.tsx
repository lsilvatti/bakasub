// @vitest-environment jsdom
import { cleanup, render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import '@renderer/i18n'
import type { Job, JobStatus, PreflightEstimate } from '@shared/ipc-contract'
import { JobDetail } from './job-detail'
import { SubtitleStill } from './subtitle-still'

const state = vi.hoisted(() => ({
  job: undefined as Job | undefined,
  estimate: undefined as PreflightEstimate | undefined
}))
type Callbacks = { onSuccess?: () => void }
const idle = { mutate: vi.fn(), isPending: false }
const action = {
  mutate: vi.fn((_v: unknown, o?: Callbacks) => o?.onSuccess?.()),
  isPending: false
}
const remove = {
  mutate: vi.fn((_v: unknown, o?: Callbacks) => o?.onSuccess?.()),
  isPending: false
}
const setModel = { mutate: vi.fn(), isPending: false }
const reveal = { mutate: vi.fn(), isPending: false }

vi.mock('@renderer/data/jobs', async (importActual) => ({
  ...(await importActual<typeof import('@renderer/data/jobs')>()),
  useJob: () => ({ data: state.job, isError: false }),
  usePreflight: () => ({
    data: state.estimate
      ? { estimate: state.estimate, coverage: undefined, prompt: undefined }
      : undefined,
    isError: false
  }),
  useJobAction: () => action,
  useRemoveJob: () => remove,
  useSetJobMemory: () => idle,
  useSetJobModel: () => setModel,
  useRevealJob: () => reveal,
  useRetryLines: () => idle,
  useRetranslate: () => idle
}))
vi.mock('@renderer/data/settings', () => ({
  useSettings: () => ({
    data: { 'models.favorites': ['google/gemini-2.5-flash', 'acme/other'] }
  })
}))
vi.mock('@renderer/data/models', () => ({
  useModels: () => ({
    data: {
      models: [{ id: 'google/gemini-2.5-flash', name: 'Google: Gemini 2.5 Flash' }],
      fetchedAt: '',
      offline: false
    }
  })
}))
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a>{children}</a>
}))
// The state-specific panels are tested on their own; here only the setup block matters.
vi.mock('./job-progress', () => ({ JobProgress: () => null }))
vi.mock('./job-result', () => ({ JobResult: () => null }))
vi.mock('./preflight-review', () => ({
  PreflightReview: ({ choices }: { choices?: React.ReactNode }) => <>{choices}</>
}))
vi.mock('./prompt-summary', () => ({ PromptSummary: () => null }))

const job = (status: JobStatus, over: Partial<Job> = {}): Job => ({
  id: 'j1',
  kind: 'pipeline',
  batchId: null,
  status,
  step: null,
  source: 'Frieren - 05.mkv',
  progress: { step: null },
  translation: {
    model: 'google/gemini-2.5-flash',
    preset: { id: 'p1', name: 'Frieren (custom)' },
    sourceLang: 'ja',
    targetLang: 'pt-BR'
  },
  memory: 'use',
  result: null,
  error: null,
  attempt: 1,
  createdAt: '2026-11-20T10:00:00.000Z',
  updatedAt: '2026-11-20T10:00:00.000Z',
  startedAt: null,
  finishedAt: null,
  ...over
})

const estimate = (toTranslate: number): PreflightEstimate => ({
  model: { id: 'google/gemini-2.5-flash', pricing: null, catalogFetchedAt: null },
  approximate: false,
  lines: { total: 10, cached: 10 - toTranslate, toTranslate, copies: 0, chunks: 1 },
  tokens: { input: { low: 1, high: 2 }, output: { low: 1, high: 2 } },
  cost: null,
  decision: 'needs-confirmation'
})

beforeEach(() => {
  state.job = undefined
  state.estimate = undefined
  vi.clearAllMocks()
})
afterEach(cleanup)

describe('JobDetail translation setup', () => {
  const statuses: JobStatus[] = [
    'queued',
    'running',
    'completed',
    'completed-with-warnings',
    'failed',
    'cancelled',
    'interrupted'
  ]

  /** The setup sits under the collapsed "Details" toggle: open it, then return the setup. */
  const openSetup = async (): Promise<HTMLElement> => {
    await userEvent.click(screen.getByRole('button', { name: 'Details' }))
    return screen.getByLabelText('Translation setup')
  }

  it.each(statuses)('shows the frozen model, preset and languages while %s', async (status) => {
    state.job = job(status)
    render(<JobDetail id="j1" />)
    const dl = await openSetup()
    const q = within(dl)
    expect(q.getByText('Google: Gemini 2.5 Flash')).toBeTruthy()
    expect(q.getByText('google/gemini-2.5-flash')).toBeTruthy()
    expect(q.getByText('Frieren (custom)')).toBeTruthy()
    expect(q.getByText('Japanese → Brazilian Portuguese')).toBeTruthy()
    expect(q.queryByText('Not recorded')).toBeNull()
  })

  it('names built-in presets in the app language and shows ids the catalog lacks', async () => {
    state.job = job('completed', {
      translation: {
        model: 'acme/retired-model',
        preset: { id: 'builtin:anime', name: 'Anime' },
        targetLang: 'en'
      }
    })
    render(<JobDetail id="j1" />)
    const q = within(await openSetup())
    expect(q.getByText('acme/retired-model')).toBeTruthy()
    expect(q.getByText('Anime')).toBeTruthy()
    expect(q.getByText('Detected automatically → English')).toBeTruthy()
  })

  it('opens a job created before the setup was recorded and says so', async () => {
    state.job = job('completed', { translation: {} })
    render(<JobDetail id="j1" />)
    const q = within(await openSetup())
    // Model, preset and target language.
    expect(q.getAllByText('Not recorded')).toHaveLength(3)
  })

  it('treats a DTO without the summary as not recorded', async () => {
    state.job = job('failed', { translation: undefined })
    render(<JobDetail id="j1" />)
    expect(within(await openSetup()).getAllByText('Not recorded')).toHaveLength(3)
  })

  it('is absent from jobs that do not translate', () => {
    state.job = job('completed', { kind: 'extract', translation: undefined, memory: undefined })
    render(<JobDetail id="j1" />)
    expect(screen.queryByLabelText('Translation setup')).toBeNull()
  })
})

describe('JobDetail header', () => {
  const finishedAt = '2026-11-30T14:20:00.000Z'
  const media = { title: 'Frieren', kind: 'series' as const, year: 2023 }

  it.each(['completed', 'completed-with-warnings', 'failed', 'cancelled', 'interrupted'] as const)(
    'a %s job: one heading line with the end date, and the status only in the result',
    (status) => {
      state.job = job(status, { finishedAt, media })
      render(<JobDetail id="j1" />)
      expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Frieren (2023)')
      const date = new Intl.DateTimeFormat('en', { dateStyle: 'short', timeStyle: 'short' }).format(
        new Date(finishedAt)
      )
      expect(screen.getByText(date)).toBeTruthy()
      // The result (mocked here) owns the status; the header does not repeat it.
      expect(document.body.textContent).not.toMatch(/Done on|Failed on|Cancelled on|Added on/)
    }
  )

  it('titles an episode with its code and a file without a title with its name', () => {
    state.job = job('completed', {
      media: { ...media, episode: { season: 1, episode: 5, title: 'Phantoms' } }
    })
    const { unmount } = render(<JobDetail id="j1" />)
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Frieren · S01E05')
    expect(screen.getByTitle('Frieren - 05.mkv')).toBeTruthy()
    unmount()
    state.job = job('completed')
    render(<JobDetail id="j1" />)
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Frieren - 05.mkv')
  })

  it('a job in progress has no date', () => {
    state.job = job('running')
    render(<JobDetail id="j1" />)
    expect(screen.queryByText(/\d{1,2}\/\d{1,2}\/\d{2,4}/)).toBeNull()
  })
})

describe('JobDetail details', () => {
  it('folds the setup under "Details" instead of repeating it in the header', async () => {
    state.job = job('completed')
    render(<JobDetail id="j1" />)
    const toggle = screen.getByRole('button', { name: 'Details' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByLabelText('Translation setup')).toBeNull()

    await userEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByLabelText('Translation setup')).toBeTruthy()
  })

  it('is absent from jobs that do not translate', () => {
    state.job = job('completed', { kind: 'extract', translation: undefined, memory: undefined })
    render(<JobDetail id="j1" />)
    expect(screen.queryByText('Details')).toBeNull()
  })
})

describe('JobDetail retry memory option', () => {
  const option = (): HTMLElement | null => screen.queryByText('Ignore the cache')

  it('is hidden when the cancelled job goes back to the cost review on retry', () => {
    state.job = job('cancelled', { step: 'preflight', finishedAt: '2026-11-30T14:20:00.000Z' })
    render(<JobDetail id="j1" />)
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
    expect(option()).toBeNull()
  })

  it('is offered when the retry resumes the translation', () => {
    state.job = job('cancelled', { step: 'translate' })
    render(<JobDetail id="j1" />)
    expect(option()).toBeTruthy()
  })

  it('is absent from completed jobs', () => {
    state.job = job('completed')
    render(<JobDetail id="j1" />)
    expect(option()).toBeNull()
  })
})

describe('JobDetail cost review', () => {
  const media = {
    title: 'Frieren',
    kind: 'series' as const,
    episode: { season: 1, episode: 5, title: 'Phantoms' }
  }
  const review = (toTranslate = 4, over: Partial<Job> = {}): void => {
    state.job = job('awaiting-confirmation', { media, ...over })
    state.estimate = estimate(toTranslate)
  }

  it('titles the episode, with the file name below and nothing about the queue state', () => {
    review()
    render(<JobDetail id="j1" />)
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Frieren · S01E05')
    expect(screen.getByTitle('Frieren - 05.mkv').textContent).toBe('Frieren - 05.mkv')
    expect(document.body.textContent).not.toMatch(
      /Waiting for your confirmation|Added on|Video translation/
    )
  })

  it('titles a file without a recognized title with its name, once', () => {
    review(4, { media: undefined })
    render(<JobDetail id="j1" />)
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Frieren - 05.mkv')
    expect(screen.getAllByTitle('Frieren - 05.mkv')).toHaveLength(1)
  })

  it('puts model, preset and language codes in one line', () => {
    review()
    render(<JobDetail id="j1" />)
    const line = screen.getByLabelText('Translation setup')
    expect(within(line).getByRole('combobox', { name: 'Model' }).textContent).toBe(
      'Google: Gemini 2.5 Flash'
    )
    expect(line.textContent).toContain('Frieren (custom)')
    expect(line.textContent).toContain('JA → PT-BR')
    expect(within(line).getByText('Manage models')).toBeTruthy()
  })

  it('says the source is automatic when it is unknown', () => {
    review(4, { translation: { model: 'acme/other', targetLang: 'pt-BR' } })
    render(<JobDetail id="j1" />)
    expect(screen.getByLabelText('Translation setup').textContent).toContain('Auto → PT-BR')
  })

  it('offers Translate when something goes to the AI, with a neutral Cancel', async () => {
    review()
    render(<JobDetail id="j1" />)
    expect(screen.queryByRole('button', { name: 'Cancel job' })).toBeNull()
    expect(screen.queryByText('Show logs')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Back to adjust' })).toBeNull()
    await userEvent.click(screen.getByRole('button', { name: 'Translate' }))
    expect(action.mutate.mock.calls[0][0]).toMatchObject({ action: 'confirm' })
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(action.mutate.mock.calls[1][0]).toMatchObject({ action: 'cancel' })
  })

  it('offers to create the subtitle when nothing goes to the AI', () => {
    review(0)
    render(<JobDetail id="j1" />)
    expect(screen.getByRole('button', { name: 'Create subtitle' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Translate' })).toBeNull()
  })

  it('links to the queue only from the wizard', () => {
    review()
    render(<JobDetail id="j1" showQueueLink />)
    expect(screen.getByText('Open in Queue')).toBeTruthy()
  })

  it('going back to adjust cancels and removes the job, then returns its choices', async () => {
    review(4, { memory: 'skip' })
    const onAdjust = vi.fn()
    render(<JobDetail id="j1" onAdjust={onAdjust} />)
    await userEvent.click(screen.getByRole('button', { name: 'Back to adjust' }))
    expect(action.mutate.mock.calls[0][0]).toMatchObject({ id: 'j1', action: 'cancel' })
    expect(remove.mutate.mock.calls[0][0]).toBe('j1')
    expect(onAdjust).toHaveBeenCalledWith(expect.objectContaining({ memory: 'skip' }))
  })

  it('a retry of some lines says only they go to the AI and offers no way back to adjust', () => {
    review(3)
    state.estimate = {
      ...state.estimate!,
      lines: { ...state.estimate!.lines, total: 3 },
      lineRetry: true
    }
    render(<JobDetail id="j1" onAdjust={vi.fn()} />)
    expect(
      screen.getByText('Only these 3 lines go to the AI. The rest of the file stays as it is.')
    ).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Back to adjust' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Translate' })).toBeTruthy()
  })

  it('confirm waits for the estimate, but cancel does not', () => {
    review()
    state.estimate = undefined
    render(<JobDetail id="j1" />)
    expect(screen.getByRole('button', { name: 'Translate' })).toHaveProperty('disabled', true)
    expect(screen.getByRole('button', { name: 'Cancel' })).toHaveProperty('disabled', false)
  })
})

describe('JobDetail reveal in folder', () => {
  const done = (outputs: string[]): Job => job('completed', { result: { outputs, warnings: [] } })

  it('shows "Show in folder" on a finished job with outputs and reveals it by id', async () => {
    state.job = done(['/out/Frieren - 05.pt-BR.mkv', '/out/Frieren - 05.pt-BR.srt'])
    render(<JobDetail id="j1" onAnother={vi.fn()} />)
    await userEvent.click(screen.getByRole('button', { name: 'Show in folder' }))
    expect(reveal.mutate.mock.calls[0][0]).toBe('j1')
  })

  it('is absent without outputs or while the job runs', () => {
    state.job = job('failed')
    const { unmount } = render(<JobDetail id="j1" />)
    expect(screen.queryByRole('button', { name: 'Show in folder' })).toBeNull()
    unmount()
    state.job = job('running', { result: { outputs: ['/x.mkv'], warnings: [] } })
    render(<JobDetail id="j1" />)
    expect(screen.queryByRole('button', { name: 'Show in folder' })).toBeNull()
  })

  it('exposes the cancel billing hint via tap popover without cancelling the job', async () => {
    state.job = job('running')
    render(<JobDetail id="j1" />)
    const help = screen.getByRole('button', { name: 'What is this?' })
    await userEvent.click(help)
    expect(action.mutate).not.toHaveBeenCalled()
    expect(screen.getByRole('dialog').textContent).toContain('keep generating')
  })
})

describe('JobDetail modes', () => {
  const outputs = { outputs: ['/out/Frieren - 05.pt-BR.srt'], warnings: [] }
  const names = (): string[] =>
    screen.queryAllByRole('button').map((b) => b.textContent?.trim() ?? '')

  it('queue: a failed job offers Remove and Retry, and no delete from history', () => {
    state.job = job('failed', { step: 'translate' })
    render(<JobDetail id="j1" onDelete={vi.fn()} />)
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Retry' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Delete from history' })).toBeNull()
  })

  it.each(['completed', 'completed-with-warnings', 'failed', 'cancelled', 'interrupted'] as const)(
    'history, %s: no run actions, only folder, details and the injected delete',
    async (status) => {
      state.job = job(status, {
        step: 'translate',
        result: outputs,
        archivedAt: '2026-12-01T10:00:00.000Z'
      })
      const onDelete = vi.fn()
      render(<JobDetail id="j1" mode="history" onDelete={onDelete} />)
      for (const name of ['Retry', 'Cancel', 'Cancel job', 'Remove', 'Translate', 'Confirm']) {
        expect(screen.queryByRole('button', { name }), name).toBeNull()
      }
      expect(screen.queryByText('Ignore the cache')).toBeNull()
      expect(screen.getByRole('button', { name: 'Details' })).toBeTruthy()
      await userEvent.click(screen.getByRole('button', { name: 'Show in folder' }))
      expect(reveal.mutate.mock.calls[0][0]).toBe('j1')
      await userEvent.click(screen.getByRole('button', { name: 'Delete from history' }))
      expect(onDelete).toHaveBeenCalledWith(expect.objectContaining({ id: 'j1' }))
      // Nothing called IPC by itself.
      expect(action.mutate).not.toHaveBeenCalled()
      expect(remove.mutate).not.toHaveBeenCalled()
      expect(names()).not.toContain('Remove')
    }
  )

  it('history: no delete button unless the screen injects one', () => {
    state.job = job('completed', { result: outputs })
    render(<JobDetail id="j1" mode="history" />)
    expect(screen.queryByRole('button', { name: 'Delete from history' })).toBeNull()
  })

  it('history: a job left in the queue as awaiting confirmation never shows the review', () => {
    state.job = job('awaiting-confirmation')
    state.estimate = estimate(4)
    render(<JobDetail id="j1" mode="history" />)
    expect(screen.queryByRole('button', { name: 'Translate' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull()
  })
})

describe('SubtitleStill', () => {
  it('uses min-h-28 so long wrapped dialogue lines are never clipped', () => {
    render(
      <SubtitleStill
        sample={[
          {
            cueId: 1,
            line: 1,
            startMs: 12_000,
            parts: [
              { kind: 'text', text: 'A long line that wraps over multiple rows on narrow phones.' }
            ]
          }
        ]}
      />
    )
    const figure = screen.getByRole('figure', { name: 'A line from your file' })
    expect(figure.className).toContain('min-h-28')
    expect(figure.className).not.toMatch(/(^|\s)h-28(\s|$)/)
  })
})
