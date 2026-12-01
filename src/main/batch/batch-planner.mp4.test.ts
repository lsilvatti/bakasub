import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { sourceKindOf } from '../../shared/file-types'
import { resolveJobSpec, type PresetSource } from '../jobs/job-spec'
import type { MkvInfo } from '../media/mkv-probe'
import { planBatch, planMuxBatch } from './batch-planner'

const INFO: MkvInfo = {
  mp4: true,
  attachments: 0,
  subtitles: [
    { id: 2, codecId: 'Timed Text', format: 'srt', streamId: 3, default: false, forced: false }
  ]
}

let root: string
beforeAll(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'bakasub-mp4-')))
  writeFileSync(join(root, 'ep01.mp4'), 'MP4')
  writeFileSync(join(root, 'ep02.MP4'), 'MP4')
  writeFileSync(join(root, 'ep01.pt-BR.srt'), '1\n00:00:01,000 --> 00:00:02,000\nOi\n')
})

describe('MP4 as a video source', () => {
  it('is classified as video, whatever the case of the extension', () => {
    expect(sourceKindOf('/v/a.mp4')).toBe('video')
    expect(sourceKindOf('/v/a.MP4')).toBe('video')
  })

  it.each(['extract', 'pipeline'] as const)(
    'is scanned and probed by the %s batch',
    async (kind) => {
      const probe = vi.fn(async () => INFO)
      const plan = await planBatch(
        { kind, source: { type: 'folder', path: root } },
        { mkv: { probe }, preferredSourceLangs: async () => ['en'] }
      )
      expect(plan.items.map((i) => [i.relPath, i.selected])).toEqual([
        ['ep01.mp4', [2]],
        ['ep02.MP4', [2]]
      ])
    }
  )

  it('is paired with its subtitle by the mux batch', async () => {
    const plan = await planMuxBatch({ kind: 'mux', source: { type: 'folder', path: root } })
    expect(plan.items.map((i) => [i.video.relPath, i.subtitles[0].relPath])).toEqual([
      ['ep01.mp4', 'ep01.pt-BR.srt']
    ])
    expect(plan.unmatchedVideos.map((v) => v.relPath)).toEqual(['ep02.MP4'])
  })

  it('is accepted by extract and mux jobs', async () => {
    const presets = {} as PresetSource
    const source = join(root, 'ep01.mp4')
    await expect(
      resolveJobSpec({ kind: 'extract', source, trackIds: [2] }, presets)
    ).resolves.toMatchObject({ kind: 'extract', source, outputDir: root })
    await expect(
      resolveJobSpec(
        {
          kind: 'mux',
          source,
          subtitles: [{ path: join(root, 'ep01.pt-BR.srt'), language: 'pt-BR' }]
        },
        presets
      )
    ).resolves.toMatchObject({ kind: 'mux', source })
  })
})
