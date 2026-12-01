import { beforeEach, describe, expect, it, vi } from 'vitest'

type Opts = { handle(payload: unknown, event: unknown): Promise<unknown> }
const registered = new Map<string, Opts>()
vi.mock('../create-handler', () => ({
  createHandler: (channel: string, opts: Opts) => registered.set(channel, opts)
}))
vi.mock('electron', () => ({ BrowserWindow: {}, dialog: {}, shell: {} }))
vi.mock('../../media/path-guard', async (original) => ({
  ...(await original<typeof import('../../media/path-guard')>()),
  validateInputFile: async (path: string) => ({ path })
}))

import { registerMediaHandlers } from './media.handler'

const probe = (info: object): Promise<unknown> => {
  registerMediaHandlers({
    mkv: { probe: async () => info }
  } as unknown as Parameters<typeof registerMediaHandlers>[0])
  return registered.get('media:probe')!.handle({ path: '/v/ep.mkv' }, { sender: {} })
}

describe('media:probe', () => {
  beforeEach(() => registered.clear())

  it('passes the video frame rate to the renderer', async () => {
    expect(await probe({ subtitles: [], attachments: 1, fps: 25 })).toEqual({
      subtitles: [],
      attachments: 1,
      fps: 25
    })
  })

  it('leaves it out when the video has none', async () => {
    expect(await probe({ subtitles: [], attachments: 0 })).not.toHaveProperty('fps')
  })
})
