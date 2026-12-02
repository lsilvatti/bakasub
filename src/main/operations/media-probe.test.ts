import { describe, expect, it, vi } from 'vitest'

vi.mock('../media/path-guard', async (original) => ({
  ...(await original<typeof import('../media/path-guard')>()),
  validateInputFile: async (path: string) => ({ path })
}))

import { mediaOperations } from './media.operations'
import { invoker } from './test-utils'

const probe = (info: object): Promise<unknown> =>
  invoker(
    mediaOperations({
      mkv: { probe: async () => info }
    } as unknown as Parameters<typeof mediaOperations>[0])
  ).invoke('media:probe', { path: '/v/ep.mkv' })

describe('media:probe', () => {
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
