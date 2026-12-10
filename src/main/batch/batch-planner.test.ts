import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import type { LooseSubtitleCandidate } from '../media/loose-subtitles'
import type { MkvInfo, SubtitleTrack } from '../media/mkv-probe'
import type { BatchPlan } from '../../shared/ipc-contract'
import { planBatch } from './batch-planner'

let root: string
beforeAll(() => {
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'bakasub-plan-')))
  for (const name of ['movie.mkv', 'ep01.mkv', 'ep02.mkv']) writeFileSync(join(root, name), 'MKV')
})

const sub = (id: number, over: Partial<SubtitleTrack> = {}): SubtitleTrack => ({
  id,
  codecId: 'S_TEXT/ASS',
  format: 'ass',
  default: false,
  forced: false,
  ...over
})
const vobsub = (id: number): SubtitleTrack =>
  sub(id, { codecId: 'S_VOBSUB', format: null, unsupported: 'image-based', language: 'en' })
const file = (
  path: string,
  over: Partial<LooseSubtitleCandidate> = {}
): LooseSubtitleCandidate => ({
  path,
  format: 'srt',
  language: 'en',
  forced: false,
  sdh: false,
  bakasubOutput: false,
  ...over
})

function plan(
  subtitles: Record<string, SubtitleTrack[]>,
  loose: Record<string, LooseSubtitleCandidate[]>,
  extra: { prefs?: string[]; kind?: 'pipeline' | 'extract'; targetLang?: string } = {}
): {
  looseSubtitles: ReturnType<typeof vi.fn<(video: string) => Promise<LooseSubtitleCandidate[]>>>
  run: () => Promise<BatchPlan>
} {
  const probe = vi.fn(async (path: string): Promise<MkvInfo> => ({
    attachments: 0,
    subtitles: subtitles[path.split('/').pop()!] ?? []
  }))
  const looseSubtitles = vi.fn(async (video: string) => loose[video.split('/').pop()!] ?? [])
  return {
    looseSubtitles,
    run: () =>
      planBatch(
        {
          kind: extra.kind ?? 'pipeline',
          source: { type: 'folder', path: root },
          targetLang: extra.targetLang
        },
        { mkv: { probe }, preferredSourceLangs: async () => extra.prefs ?? ['en'], looseSubtitles }
      )
  }
}

describe('planBatch with loose subtitles', () => {
  it('a video with only VobSub plus a compatible loose subtitle is not skipped', async () => {
    const srt = file(join(root, 'movie.en.srt'))
    const { run } = plan({ 'movie.mkv': [vobsub(2)] }, { 'movie.mkv': [srt] })
    const item = (await run()).items.find((i) => i.relPath === 'movie.mkv')!
    expect(item.skipped).toBeUndefined()
    expect(item.selected).toEqual([])
    expect(item.subtitle).toEqual({ path: srt.path, language: 'en' })
    expect(item.looseSubtitles).toEqual([srt])
  })

  it('without a language in the file name, the subtitle carries no language', async () => {
    const srt = file(join(root, 'movie.srt'), { language: null })
    const { run } = plan({ 'movie.mkv': [vobsub(2)] }, { 'movie.mkv': [srt] })
    const item = (await run()).items.find((i) => i.relPath === 'movie.mkv')!
    expect(item.subtitle).toEqual({ path: srt.path })
  })

  it('VobSub only and no loose file keeps no-supported-track', async () => {
    const { run } = plan({ 'movie.mkv': [vobsub(2)] }, {})
    const item = (await run()).items.find((i) => i.relPath === 'movie.mkv')!
    expect(item).toMatchObject({ selected: [], skipped: 'no-supported-track' })
    expect(item.subtitle).toBeUndefined()
    expect(item.looseSubtitles).toBeUndefined()
  })

  it('an earlier BakaSub output next to a VobSub-only video is not a source', async () => {
    const out = file(join(root, 'movie.pt-BR.srt'), { language: 'pt-BR', bakasubOutput: true })
    const { run } = plan({ 'movie.mkv': [vobsub(2)] }, { 'movie.mkv': [out] }, { prefs: ['pt'] })
    const item = (await run()).items.find((i) => i.relPath === 'movie.mkv')!
    expect(item).toMatchObject({ selected: [], skipped: 'no-supported-track' })
    expect(item.subtitle).toBeUndefined()
    expect(item.looseSubtitles).toEqual([out])
  })

  it('embedded ja + loose en with "Translate from = en": the loose file is the source', async () => {
    const srt = file(join(root, 'ep01.en.srt'))
    const { run } = plan({ 'ep01.mkv': [sub(2, { language: 'ja' })] }, { 'ep01.mkv': [srt] })
    const item = (await run()).items.find((i) => i.relPath === 'ep01.mkv')!
    expect(item).toMatchObject({ selected: [], subtitle: { path: srt.path, language: 'en' } })
  })

  it('embedded en ASS keeps the track, and the loose file stays as an alternative', async () => {
    const srt = file(join(root, 'ep02.en.srt'))
    const { run } = plan({ 'ep02.mkv': [sub(2, { language: 'en' })] }, { 'ep02.mkv': [srt] })
    const item = (await run()).items.find((i) => i.relPath === 'ep02.mkv')!
    expect(item.selected).toEqual([2])
    expect(item.subtitle).toBeUndefined()
    expect(item.looseSubtitles).toEqual([srt])
  })

  it('exact tie: the embedded track wins', async () => {
    const srt = file(join(root, 'ep02.en.srt'))
    const { run } = plan(
      { 'ep02.mkv': [sub(4, { language: 'en', format: 'srt', codecId: 'S_TEXT/UTF8' })] },
      { 'ep02.mkv': [srt] }
    )
    const item = (await run()).items.find((i) => i.relPath === 'ep02.mkv')!
    expect(item.selected).toEqual([4])
    expect(item.subtitle).toBeUndefined()
  })

  it('passes the target language to the discovery, and never lists loose files for extract', async () => {
    const pipeline = plan({}, {}, { targetLang: 'pt-BR' })
    await pipeline.run()
    expect(pipeline.looseSubtitles).toHaveBeenCalledWith(
      expect.stringMatching(/\.mkv$/),
      expect.objectContaining({ targetLang: 'pt-BR' })
    )
    const extract = plan({ 'movie.mkv': [sub(2)] }, {}, { kind: 'extract' })
    await extract.run()
    expect(extract.looseSubtitles).not.toHaveBeenCalled()
  })

  it('a failed discovery does not fail the plan', async () => {
    const probe = vi.fn(async (): Promise<MkvInfo> => ({ attachments: 0, subtitles: [sub(2)] }))
    const p = await planBatch(
      { kind: 'pipeline', source: { type: 'folder', path: root } },
      {
        mkv: { probe },
        preferredSourceLangs: async () => ['en'],
        looseSubtitles: async () => {
          throw new Error('EIO')
        }
      }
    )
    expect(p.items.every((i) => i.selected[0] === 2 && !i.skipped)).toBe(true)
  })
})
