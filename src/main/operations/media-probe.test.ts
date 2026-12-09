import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('../media/path-guard', async (original) => ({
  ...(await original<typeof import('../media/path-guard')>()),
  validateInputFile: async (path: string) => ({ path })
}))

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { AppError } from '../errors'
import { mediaOperations } from './media.operations'
import { invoker, fakeFilePicker } from './test-utils'
import type { FilePicker } from './ports'

const ops = (info: object): ReturnType<typeof mediaOperations> =>
  mediaOperations({
    mkv: { probe: async () => info }
  } as unknown as Parameters<typeof mediaOperations>[0])

const probe = (info: object, path = '/v/ep.mkv', extra: object = {}): Promise<unknown> =>
  invoker(ops(info)).invoke('media:probe', { path, ...extra })

describe('media:probe', () => {
  it('passes the video frame rate to the renderer', async () => {
    expect(await probe({ subtitles: [], attachments: 1, fps: 25 })).toMatchObject({
      subtitles: [],
      attachments: 1,
      fps: 25
    })
  })

  it('leaves it out when the video has none', async () => {
    expect(await probe({ subtitles: [], attachments: 0 })).not.toHaveProperty('fps')
  })
})

describe('media:probe loose subtitles', () => {
  let dir: string
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'bakasub-probe-'))
    for (const f of ['ep.mkv', 'ep.en.srt', 'ep.pt-BR.ass', 'ep.pt-BR.bakasub.srt', 'other.srt'])
      writeFileSync(join(dir, f), 'x')
  })
  afterEach(() => rmSync(dir, { recursive: true, force: true }))

  it('returns the compatible subtitle files next to the video', async () => {
    const res = (await probe({ subtitles: [], attachments: 0 }, join(dir, 'ep.mkv'))) as {
      looseSubtitles: { path: string; language: string | null; bakasubOutput: boolean }[]
    }
    expect(res.looseSubtitles.map((l) => [l.path, l.language, l.bakasubOutput])).toEqual([
      [join(dir, 'ep.en.srt'), 'en', false],
      [join(dir, 'ep.pt-BR.ass'), 'pt-BR', false],
      [join(dir, 'ep.pt-BR.bakasub.srt'), 'pt-BR', true]
    ])
  })

  it('marks the file the app writes for the target language as its own output', async () => {
    const res = (await probe({ subtitles: [], attachments: 0 }, join(dir, 'ep.mkv'), {
      targetLang: 'en'
    })) as { looseSubtitles: { path: string; bakasubOutput: boolean }[] }
    expect(res.looseSubtitles.find((l) => l.path.endsWith('ep.en.srt'))?.bakasubOutput).toBe(true)
  })

  it('is an empty list, not a failure, when the folder cannot be listed', async () => {
    expect(
      await probe({ subtitles: [], attachments: 0 }, join(dir, 'gone', 'ep.mkv'))
    ).toMatchObject({
      looseSubtitles: []
    })
    const ctx = {
      files: fakeFilePicker() as unknown as FilePicker,
      confinePath: async () => {
        throw new AppError('INVALID_PATH', 'outside-roots')
      }
    }
    expect(
      await invoker(ops({ subtitles: [], attachments: 0 }), ctx).invoke('media:probe', {
        path: join(dir, 'ep.mkv')
      })
    ).toMatchObject({ looseSubtitles: [] })
  })

  it('lists nothing outside the allowed folders (confinePath of the server)', async () => {
    const ctx = {
      files: fakeFilePicker() as unknown as FilePicker,
      // Only `ep.en.srt` stays inside the roots.
      confinePath: async (p: string) => {
        if (p.includes('pt-BR')) throw new AppError('INVALID_PATH', 'outside-roots')
        return p
      }
    }
    const res = (await invoker(ops({ subtitles: [], attachments: 0 }), ctx).invoke('media:probe', {
      path: join(dir, 'ep.mkv')
    })) as { looseSubtitles: { path: string }[] }
    expect(res.looseSubtitles.map((l) => l.path)).toEqual([join(dir, 'ep.en.srt')])
  })
})
