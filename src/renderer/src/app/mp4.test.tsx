// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { createMemoryHistory } from '@tanstack/react-router'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  BatchMuxPlan,
  BatchPlan,
  BatchPlanRequest,
  Job,
  MediaProbe,
  SidecarReport,
  SidecarState,
  SubtitleTrackInfo
} from '@shared/ipc-contract'
import { App } from '@renderer/app/app'
import { createAppRouter } from '@renderer/app/router'
import { JobResult } from '@renderer/components/jobs/job-result'
import { answerToolDownload } from '@renderer/test/tool-download'
import { installFakeApi, ok } from '@renderer/test/fake-api'
import { onboardedSettings } from '@renderer/test/fixtures'

const EXTRACTION = /MP4 subtitles are saved as SRT/
const ORIGINALS = /Subtitles already inside the MP4/
const NEEDS_FFMPEG = /takes ffmpeg, which was not found/

const textTrack: SubtitleTrackInfo = {
  id: 2,
  codecId: 'Timed Text',
  format: 'srt',
  streamId: 3,
  language: 'en',
  default: false,
  forced: false
}
const mp4: MediaProbe = { mp4: true, attachments: 0, subtitles: [textTrack] }
const mp4WithoutText: MediaProbe = { mp4: true, attachments: 0, subtitles: [] }
const mkv: MediaProbe = {
  attachments: 0,
  subtitles: [{ ...textTrack, codecId: 'S_TEXT/UTF8', streamId: undefined }]
}

const report = (ffmpeg: SidecarState): SidecarReport => ({
  checkedAt: '',
  manifestUpdatedAt: '',
  offline: false,
  installDir: '/bin',
  ready: true,
  tools: [
    {
      name: 'ffmpeg',
      required: false,
      requiredVersion: '9.0.2',
      lost: null,
      state: ffmpeg,
      source: ffmpeg === 'ok' ? 'system' : null,
      path: ffmpeg === 'ok' ? '/usr/bin/ffmpeg' : null,
      installedVersion: ffmpeg === 'ok' ? '9.0.2' : null
    }
  ]
})

const batchItems: BatchPlan['items'] = [
  { path: '/v/Show - 01.mp4', relPath: 'Show - 01.mp4', tracks: [textTrack], selected: [2] },
  {
    path: '/v/Show - 02.mp4',
    relPath: 'Show - 02.mp4',
    tracks: [],
    selected: [],
    skipped: 'no-subtitle-track'
  }
]

const muxPlan: BatchMuxPlan = {
  kind: 'mux',
  root: '/v',
  items: [
    {
      video: { path: '/v/ep01.mp4', relPath: 'ep01.mp4' },
      subtitles: [
        { path: '/v/ep01.en.srt', relPath: 'ep01.en.srt', language: 'en', matchedBy: 'name' }
      ]
    }
  ],
  unmatchedVideos: [],
  unmatchedSubtitles: [],
  rejected: [],
  truncated: false
}

function setup(
  path: string,
  o: { probe?: MediaProbe; video?: string; ffmpeg?: SidecarState } = {}
): { install: ReturnType<typeof vi.fn> } {
  let ffmpeg: SidecarState = o.ffmpeg ?? 'ok'
  const install = vi.fn(async (tools: string[]) => {
    ffmpeg = 'ok'
    return { ok: true as const, data: { outcome: 'installed' as const, tools } }
  })
  installFakeApi({
    jobs: { list: () => ok([]) },
    sidecars: { check: () => ok(report(ffmpeg)), install },
    settings: {
      apiKeyStatus: () => ok({ present: true, protection: 'os' as const }),
      get: () => ok(onboardedSettings)
    },
    presets: { list: () => ok([]) },
    dialog: {
      openFolder: () => ok({ path: '/v' }),
      openFiles: (kind) =>
        ok({ paths: kind === 'media' || kind === 'any' ? [o.video ?? '/v/ep01.mp4'] : [] })
    },
    media: {
      probe: () => ok(o.probe ?? mp4),
      identify: () =>
        ok({ release: { title: 'Show' }, status: 'not-found', match: null, episode: null }),
      search: () => ok([])
    },
    batches: {
      plan: ((req: BatchPlanRequest | { kind: 'mux' }) =>
        req.kind === 'mux'
          ? ok(muxPlan)
          : ok({
              kind: req.kind,
              root: '/v',
              rejected: [],
              truncated: false,
              items: req.kind === 'translate' ? [] : batchItems
            })) as never
    }
  })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createAppRouter({
    queryClient,
    history: createMemoryHistory({ initialEntries: [path] })
  })
  render(<App queryClient={queryClient} router={router} />)
  return { install }
}

afterEach(cleanup)

const browse = async (): Promise<void> =>
  userEvent.click(await screen.findByRole('button', { name: 'Browse files' }))
const button = (name: string): HTMLButtonElement =>
  screen.getByRole('button', { name }) as HTMLButtonElement
const next = async (): Promise<void> =>
  userEvent.click(await screen.findByRole('button', { name: 'Continue' }))
const toFolderBatch = async (): Promise<void> => {
  await userEvent.click(await screen.findByRole('button', { name: 'Select several files' }))
  await userEvent.click(screen.getByRole('button', { name: 'Choose a folder' }))
}

describe('Extract from an MP4', () => {
  it('without ffmpeg: warns, offers the download and only then allows starting', async () => {
    const { install } = setup('/extract', { ffmpeg: 'missing' })
    await browse()
    expect(await screen.findByText(EXTRACTION)).toBeTruthy()
    expect(await screen.findByText(NEEDS_FFMPEG)).toBeTruthy()
    expect(button('Extract').disabled).toBe(true)
    await userEvent.click(button('Download ffmpeg'))
    await answerToolDownload()
    expect(install).toHaveBeenCalledWith(['ffmpeg'])
    await waitFor(() => expect(button('Extract').disabled).toBe(false))
    expect(screen.queryByText(NEEDS_FFMPEG)).toBeNull()
  })

  it('with ffmpeg: only the formatting warning, before starting', async () => {
    setup('/extract')
    await browse()
    expect(await screen.findByText(EXTRACTION)).toBeTruthy()
    await waitFor(() => expect(button('Extract').disabled).toBe(false))
    expect(screen.queryByRole('button', { name: 'Download ffmpeg' })).toBeNull()
  })

  it('a platform without a download says to install it', async () => {
    setup('/extract', { ffmpeg: 'unsupported' })
    await browse()
    expect(await screen.findByText(/Install version 9\.0\.2 or later/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Download ffmpeg' })).toBeNull()
  })

  it('without a text track: says what happened and what to do', async () => {
    setup('/extract', { probe: mp4WithoutText, ffmpeg: 'missing' })
    await browse()
    expect(await screen.findByText('This MP4 has no text subtitle track.')).toBeTruthy()
    expect(screen.getByText(/open Translate and use a subtitle file/)).toBeTruthy()
    expect(screen.queryByText(EXTRACTION)).toBeNull()
    expect(screen.queryByText(NEEDS_FFMPEG)).toBeNull()
  })

  it('an MKV shows nothing about MP4 or ffmpeg', async () => {
    setup('/extract', { probe: mkv, video: '/v/ep01.mkv', ffmpeg: 'missing' })
    await browse()
    await screen.findByRole('group', { name: 'Pick the subtitle track' })
    expect(screen.queryByText(EXTRACTION)).toBeNull()
    expect(screen.queryByText(NEEDS_FFMPEG)).toBeNull()
    await waitFor(() => expect(button('Extract').disabled).toBe(false))
  })
})

describe('Mux from an MP4', () => {
  it('warns about the kept subtitles, without asking for ffmpeg', async () => {
    setup('/mux', { ffmpeg: 'missing' })
    await browse()
    expect(await screen.findByText(ORIGINALS)).toBeTruthy()
    expect(screen.queryByText(NEEDS_FFMPEG)).toBeNull()
    await userEvent.click(
      screen.getByRole('checkbox', { name: 'Keep the subtitles already in the video' })
    )
    expect(screen.queryByText(ORIGINALS)).toBeNull()
  })

  it('several videos: the warning is on the output step', async () => {
    setup('/mux', { ffmpeg: 'missing' })
    await toFolderBatch()
    await screen.findByText('1 video with subtitles')
    await next()
    await next()
    expect(await screen.findByText(ORIGINALS)).toBeTruthy()
    expect(button('Embed in 1 video').disabled).toBe(false)
  })
})

describe('Translate an MP4', () => {
  it('without ffmpeg the track step offers the download and blocks', async () => {
    setup('/translate', { ffmpeg: 'missing' })
    await browse()
    await next()
    expect(await screen.findByText(NEEDS_FFMPEG)).toBeTruthy()
    expect(screen.getByText(EXTRACTION)).toBeTruthy()
    expect(button('Continue').disabled).toBe(true)
    await userEvent.click(button('Download ffmpeg'))
    await answerToolDownload()
    await waitFor(() => expect(button('Continue').disabled).toBe(false))
  })

  it('the output step warns about the originals only when a video is written', async () => {
    setup('/translate')
    await browse()
    await next()
    // One text track: the track step is skipped.
    await screen.findByRole('heading', { name: 'How to translate' })
    await waitFor(() => expect(button('Continue').disabled).toBe(false))
    await next()
    expect(await screen.findByText(ORIGINALS)).toBeTruthy()
    expect(screen.getByText(EXTRACTION)).toBeTruthy()
    await userEvent.click(screen.getByRole('radio', { name: /Subtitle file only/ }))
    expect(screen.queryByText(ORIGINALS)).toBeNull()
    expect(screen.getByText(EXTRACTION)).toBeTruthy()
  })

  it('without a text track: points to a subtitle file or OpenSubtitles', async () => {
    setup('/translate', { probe: mp4WithoutText })
    await browse()
    await next()
    expect(await screen.findByText('This MP4 has no text subtitle track.')).toBeTruthy()
    expect(screen.getByText(/search OpenSubtitles for one/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Choose a subtitle file' })).toBeTruthy()
  })
})

describe('Several MP4 files', () => {
  it('extract: explains the skipped MP4 and blocks on the missing ffmpeg', async () => {
    setup('/extract', { ffmpeg: 'missing' })
    await toFolderBatch()
    expect(await screen.findByText('MP4 without a text subtitle')).toBeTruthy()
    expect(screen.getByText(/Translate those one at a time/)).toBeTruthy()
    await next()
    expect(await screen.findByText(NEEDS_FFMPEG)).toBeTruthy()
    expect(screen.getByText(EXTRACTION)).toBeTruthy()
    expect(button('Continue').disabled).toBe(true)
    await userEvent.click(button('Download ffmpeg'))
    await answerToolDownload()
    await waitFor(() => expect(button('Continue').disabled).toBe(false))
  })

  it('translate: the track step offers the download and blocks', async () => {
    setup('/translate', { ffmpeg: 'missing' })
    await toFolderBatch()
    await waitFor(() => expect(button('Continue').disabled).toBe(false))
    await next()
    expect(await screen.findByText(NEEDS_FFMPEG)).toBeTruthy()
    expect(screen.getByText(EXTRACTION)).toBeTruthy()
    expect(button('Continue').disabled).toBe(true)
  })
})

const finished = (over: Partial<Job>): Job => ({
  id: 'j1',
  kind: 'pipeline',
  batchId: null,
  status: 'completed-with-warnings',
  step: 'mux',
  source: 'ep01.mp4',
  progress: { step: 'mux' },
  result: { outputs: [], warnings: [{ code: 'mp4-extracted' }, { code: 'mp4-originals' }] },
  error: null,
  attempt: 1,
  createdAt: '',
  updatedAt: '',
  startedAt: null,
  finishedAt: null,
  ...over
})

describe('The result of an MP4 job', () => {
  const show = (job: Job): void => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <JobResult job={job} />
      </QueryClientProvider>
    )
  }

  it('shows what was lost without having to open the warnings', () => {
    installFakeApi({ sidecars: { check: () => ok(report('ok')) } })
    show(finished({}))
    expect(screen.getByText(EXTRACTION).closest('details')).toBeNull()
    expect(screen.getByText(ORIGINALS).closest('details')).toBeNull()
    expect(screen.queryByText('Warnings')).toBeNull()
  })

  it('a job that failed for lack of ffmpeg offers its download', async () => {
    const install = vi.fn(async () => ({
      ok: true as const,
      data: { outcome: 'declined' as const }
    }))
    installFakeApi({ sidecars: { check: () => ok(report('missing')), install } })
    show(
      finished({
        status: 'failed',
        step: 'probe',
        result: null,
        error: { code: 'FFMPEG_MISSING', message: 'ffmpeg' }
      })
    )
    await userEvent.click(await screen.findByRole('button', { name: 'Download ffmpeg' }))
    await answerToolDownload()
    expect(install).toHaveBeenCalledWith(['ffmpeg'])
  })
})
