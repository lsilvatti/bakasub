// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type {
  IpcResult,
  SubtitleSearchRequest,
  SubtitleSearchResponse,
  SubtitleSearchResult
} from '@shared/ipc-contract'
import type { ErrorCode } from '@shared/error-codes'
import { i18n } from '@renderer/i18n'
import { installFakeApi, ok } from '@renderer/test/fake-api'
import { OpenSubtitlesSearch } from './opensubtitles-search'

const VIDEO = '/videos/Sons of Anarchy (2008) - S01E01 - Pilot [Bluray-1080p].mkv'

const download = vi.fn(() =>
  ok({ path: '/cache/1.srt', name: '1.srt', format: 'srt' as const, cached: false })
)

const failure = (code: ErrorCode): Promise<IpcResult<SubtitleSearchResponse>> =>
  Promise.resolve({ ok: false, error: { code, message: 'for the logs only' } })

function setup(
  answer: (req: SubtitleSearchRequest) => Promise<IpcResult<SubtitleSearchResponse>>,
  videoPath = VIDEO,
  videoFps?: number,
  onPick: (subtitle: unknown) => void = () => undefined,
  context?: { title?: string; season?: number | null; episode?: number | null }
): ReturnType<typeof vi.fn> {
  const search = vi.fn(answer)
  installFakeApi({
    media: {
      probe: () => ok({ subtitles: [], attachments: 0, ...(videoFps ? { fps: videoFps } : {}) })
    },
    settings: {
      get: () => new Promise(() => undefined),
      openSubtitlesStatus: () => ok({ keyPresent: true, username: null })
    },
    subtitles: { search, download }
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nextProvider i18n={i18n}>
        <OpenSubtitlesSearch
          videoPath={videoPath}
          context={context}
          open
          onOpenChange={() => undefined}
          onPick={onPick}
        />
      </I18nextProvider>
    </QueryClientProvider>
  )
  return search
}

const result = (
  fileId: number,
  patch: Partial<SubtitleSearchResult> = {}
): SubtitleSearchResult => ({
  fileId,
  release: `Release ${fileId}`,
  language: 'en',
  downloads: 10,
  hashMatch: false,
  hearingImpaired: false,
  machineTranslated: false,
  trusted: false,
  ...patch
})

const found =
  (...results: SubtitleSearchResult[]) =>
  (): Promise<IpcResult<SubtitleSearchResponse>> =>
    ok({ query: 'Sons of Anarchy', season: 1, episode: 1, results })

const row = async (release: string): Promise<HTMLElement> =>
  (await screen.findByText(release)).closest('li')!

const field = async (label: string): Promise<HTMLInputElement> =>
  (await screen.findByLabelText(label)) as HTMLInputElement
const values = async (): Promise<string[]> =>
  Promise.all(['Title', 'Season', 'Episode'].map(async (l) => (await field(l)).value))

describe('library context', () => {
  it('searches with the title, season and episode the library knows', async () => {
    const search = setup(found(), '/videos/x.mkv', undefined, undefined, {
      title: 'Frieren',
      season: 1,
      episode: 5
    })
    await waitFor(() => expect(search).toHaveBeenCalled())
    expect(search.mock.calls[0][0]).toMatchObject({
      videoPath: '/videos/x.mkv',
      query: 'Frieren',
      season: 1,
      episode: 5
    })
  })
})

afterEach(() => {
  cleanup()
  download.mockClear()
})

describe('OpenSubtitles search form', () => {
  it('is filled from the file name before the search answers', async () => {
    setup(() => new Promise(() => undefined))
    expect(await values()).toEqual(['Sons of Anarchy', '1', '1'])
  })

  it('leaves season and episode empty when the name has none', async () => {
    setup(() => new Promise(() => undefined), 'C:\\videos\\Arrival.2016.1080p.mkv')
    expect(await values()).toEqual(['Arrival', '', ''])
  })

  it('stays filled when the search fails, and the fields remain editable', async () => {
    const search = setup(() => failure('OPENSUBTITLES_UNAVAILABLE'))
    expect((await screen.findByRole('alert')).textContent).toBe(
      'OpenSubtitles is down right now. Try again later.'
    )
    expect(await values()).toEqual(['Sons of Anarchy', '1', '1'])

    const episode = await field('Episode')
    await userEvent.clear(episode)
    await userEvent.type(episode, '2')
    await userEvent.click(screen.getByRole('button', { name: 'Search' }))
    await waitFor(() =>
      expect(search).toHaveBeenLastCalledWith({
        videoPath: VIDEO,
        query: 'Sons of Anarchy',
        languages: ['en'],
        season: 1,
        episode: 2
      })
    )
  })

  it('searching again with the same fields after a failure asks the service again', async () => {
    const search = setup(() => failure('OPENSUBTITLES_UNAVAILABLE'))
    await screen.findByRole('alert')
    const button = (): HTMLElement => screen.getByRole('button', { name: 'Search' })
    await userEvent.click(button())
    await waitFor(() => expect(search).toHaveBeenCalledTimes(2))
    await screen.findByRole('alert')
    await userEvent.click(button())
    await waitFor(() => expect(search).toHaveBeenCalledTimes(3))
  })
})

describe('OpenSubtitles sync warnings', () => {
  const NOT_CONFIRMED = /Sync is not confirmed/
  const FPS = / fps, video at /

  it('shows both rates on a result that differs, before its button, without blocking it', async () => {
    setup(found(result(1, { fps: 25 })), VIDEO, 24000 / 1001)
    const item = within(await row('Release 1'))
    const warning = await item.findByText(FPS)
    expect(warning.textContent).toBe('May be out of sync: subtitle at 25 fps, video at 23.976 fps.')

    const button = item.getByRole('button', { name: 'Use Release 1' })
    expect(warning.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(button.getAttribute('aria-describedby')).toBe(warning.id)
    expect((button as HTMLButtonElement).disabled).toBe(false)
    await userEvent.click(button)
    await waitFor(() => expect(download).toHaveBeenCalledWith(1))
  })

  it('warns only the results that differ', async () => {
    setup(found(result(1, { fps: 25 }), result(2, { fps: 23.98 }), result(3)), VIDEO, 24000 / 1001)
    await within(await row('Release 1')).findByText(FPS)
    expect(within(await row('Release 2')).queryByText(FPS)).toBeNull()
    expect(within(await row('Release 3')).queryByText(FPS)).toBeNull()
  })

  it('says nothing about the frame rate when the video has none', async () => {
    setup(found(result(1, { fps: 25 })))
    await row('Release 1')
    await waitFor(() => expect(screen.queryByText(FPS)).toBeNull())
  })

  it('warns once, above the list, when no result is a hash match', async () => {
    setup(found(result(1, { fps: 23.976 }), result(2)), VIDEO, 24000 / 1001)
    const notice = await screen.findByText(NOT_CONFIRMED)
    expect(screen.getAllByText(/out of sync|not confirmed/i)).toHaveLength(1)
    expect(notice.closest('li')).toBeNull()
    const list = screen.getByRole('list')
    expect(notice.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('puts the note about unmarked results above the list when some are a hash match', async () => {
    setup(found(result(1, { hashMatch: true }), result(2)))
    await row('Release 1')
    expect(screen.queryByText(NOT_CONFIRMED)).toBeNull()
    const note = screen.getByText(/without the “Made for this file” mark/)
    const list = screen.getByRole('list')
    expect(note.compareDocumentPosition(list) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(screen.getAllByText(/out of sync/i)).toHaveLength(1)
  })

  it('does not question the frame rate of a hash match', async () => {
    setup(
      found(result(1, { hashMatch: true, fps: 25 }), result(2, { fps: 25 })),
      VIDEO,
      24000 / 1001
    )
    await within(await row('Release 2')).findByText(FPS)
    const matched = within(await row('Release 1'))
    expect(matched.queryByText(FPS)).toBeNull()
    expect(
      matched.getByRole('button', { name: 'Use Release 1' }).getAttribute('aria-describedby')
    ).toBeNull()
  })

  it.each([
    ['a differing rate', { fps: 25 }, { frameRates: { subtitle: 25, video: 24000 / 1001 } }],
    ['no match for the file', {}, {}],
    ['a hash match', { hashMatch: true, fps: 25 }, undefined]
  ])('a picked subtitle takes its sync risk with it: %s', async (_name, patch, syncRisk) => {
    const onPick = vi.fn()
    setup(found(result(1, patch)), VIDEO, 24000 / 1001, onPick)
    const item = within(await row('Release 1'))
    // The frame rate of the video arrives with the probe.
    if (syncRisk && 'frameRates' in syncRisk) await item.findByText(FPS)
    await userEvent.click(item.getByRole('button', { name: 'Use Release 1' }))
    await waitFor(() => expect(onPick).toHaveBeenCalled())
    expect(onPick.mock.calls[0][0].syncRisk).toEqual(syncRisk)
  })

  it('says nothing about sync when there is no result', async () => {
    setup(found())
    await screen.findByText(/No subtitles found/)
    expect(screen.queryByText(/out of sync|not confirmed/i)).toBeNull()
  })

  it('uses a two-column form grid and stacked result actions below sm so release names keep width', async () => {
    const longRelease = 'Sons.of.Anarchy.S01E01.Pilot.1080p.BluRay.x264-LONGRELEASEGROUP'
    setup(found(result(1, { release: longRelease })))

    const titleLabel = (await field('Title')).closest('label')!
    expect(titleLabel.className).toContain('col-span-2')
    expect(titleLabel.className).toContain('sm:col-span-1')
    expect(titleLabel.parentElement!.className).toContain('grid-cols-2')
    expect(titleLabel.parentElement!.className).toContain('sm:grid-cols-[minmax(0,1fr)_5rem_5rem]')

    const item = await row(longRelease)
    expect(item.className).toContain('flex-col')
    expect(item.className).toContain('sm:flex-row')
  })
})
