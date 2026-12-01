// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { cleanup, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { I18nextProvider } from 'react-i18next'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IpcResult, SubtitleSearchRequest, SubtitleSearchResponse } from '@shared/ipc-contract'
import type { ErrorCode } from '@shared/error-codes'
import { i18n } from '@renderer/i18n'
import { installFakeApi, ok } from '@renderer/test/fake-api'
import { OpenSubtitlesSearch } from './opensubtitles-search'

const VIDEO = '/videos/Sons of Anarchy (2008) - S01E01 - Pilot [Bluray-1080p].mkv'

const failure = (code: ErrorCode): Promise<IpcResult<SubtitleSearchResponse>> =>
  Promise.resolve({ ok: false, error: { code, message: 'for the logs only' } })

function setup(
  answer: (req: SubtitleSearchRequest) => Promise<IpcResult<SubtitleSearchResponse>>,
  videoPath = VIDEO
): ReturnType<typeof vi.fn> {
  const search = vi.fn(answer)
  installFakeApi({
    settings: {
      get: () => new Promise(() => undefined),
      openSubtitlesStatus: () => ok({ keyPresent: true, username: null })
    },
    subtitles: { search }
  })
  render(
    <QueryClientProvider client={new QueryClient()}>
      <I18nextProvider i18n={i18n}>
        <OpenSubtitlesSearch
          videoPath={videoPath}
          open
          onOpenChange={() => undefined}
          onPick={() => undefined}
        />
      </I18nextProvider>
    </QueryClientProvider>
  )
  return search
}

const field = async (label: string): Promise<HTMLInputElement> =>
  (await screen.findByLabelText(label)) as HTMLInputElement
const values = async (): Promise<string[]> =>
  Promise.all(['Title', 'Season', 'Episode'].map(async (l) => (await field(l)).value))

afterEach(cleanup)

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
