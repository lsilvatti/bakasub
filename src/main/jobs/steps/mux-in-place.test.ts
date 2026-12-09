import { mkdtempSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { SubtitleTrackInfo } from '../../../shared/ipc-contract'
import type { Artifacts } from '../artifacts'
import type { JobSpec } from '../job-spec'
import type { StepContext } from '../step-context'
import * as pathGuard from '../../media/path-guard'
import { muxStep } from './mux.step'
import { probeStep } from './probe.step'

const SRT = '1\n00:00:01,000 --> 00:00:02,000\nOlá.\n'
const track = (id: number, name?: string, language = 'pt-BR'): SubtitleTrackInfo => ({
  id,
  codecId: 'S_TEXT/UTF8',
  format: 'srt',
  language,
  ...(name ? { name } : {}),
  default: false,
  forced: false
})

let dir: string
let source: string
let translated: string
beforeEach(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bakasub-inplace-')))
  source = join(dir, 'ep01.mkv')
  translated = join(dir, 'work.srt')
  writeFileSync(source, 'original')
  writeFileSync(translated, SRT)
})

const spec = (over: object = {}): JobSpec =>
  ({
    kind: 'pipeline',
    source,
    sourceSize: 8,
    outputDir: dir,
    trackId: 2,
    preset: {
      id: 'p',
      name: 'P',
      mediaType: 'anime',
      model: 'a/b',
      glossary: [],
      temperature: 0.3,
      prompt: ''
    },
    targetLang: 'pt-BR',
    sourceLang: 'en',
    setDefault: true,
    keepOriginalSubtitles: true,
    outputMode: 'mux',
    confirmBeforeTranslate: false,
    ...over
  }) as JobSpec

function ctx(
  s: JobSpec,
  tracks: SubtitleTrackInfo[],
  mux = vi.fn(async (plan: { output: string }) => {
    writeFileSync(plan.output, 'muxed')
    return { warnings: [] }
  })
): { ctx: StepContext; mux: typeof mux } {
  const artifacts: Artifacts = {
    probe: { tracks: [] },
    translate: {
      file: { path: translated, size: SRT.length, sha256: 'x', format: 'srt' },
      failedLines: [],
      usage: {} as never,
      cache: { hits: 0, misses: 0 }
    }
  }
  return {
    mux,
    ctx: {
      spec: s,
      workDir: dir,
      artifacts,
      signal: new AbortController().signal,
      deps: {
        mkv: { probe: vi.fn(async () => ({ subtitles: tracks, attachments: 0 })), mux }
      } as never,
      progress: () => undefined,
      warn: () => undefined,
      recordUsage: () => undefined
    }
  }
}

describe('mux in place', () => {
  it('replaces the source MKV atomically, leaving no partial file', async () => {
    const c = ctx(spec(), [track(2, 'English', 'en')])
    await muxStep(c.ctx)
    expect(c.ctx.artifacts.mux?.output).toBe(source)
    expect(readFileSync(source, 'utf8')).toBe('muxed')
    expect(readdirSync(dir).sort()).toEqual(['ep01.mkv', 'work.srt'])
  })

  it('reads the tracks again and drops an earlier BakaSub translation in the same language', async () => {
    const c = ctx(spec(), [
      track(2, 'English', 'en'),
      track(3, 'Brazilian Portuguese (BakaSub)'),
      track(4, 'Spanish (BakaSub)', 'es')
    ])
    await muxStep(c.ctx)
    expect(c.mux.mock.calls[0][0]).toMatchObject({
      source,
      dropSubtitleTrackIds: [3],
      sourceSubtitleTrackIds: [2, 4]
    })
  })

  it('a failed mux leaves the source untouched', async () => {
    const mux = vi.fn(async (plan: { output: string }) => {
      writeFileSync(plan.output, 'half')
      throw new Error('mkvmerge died')
    })
    const c = ctx(spec(), [], mux)
    await expect(muxStep(c.ctx)).rejects.toThrow('mkvmerge died')
    expect(readFileSync(source, 'utf8')).toBe('original')
    expect(readdirSync(dir).sort()).toEqual(['ep01.mkv', 'work.srt'])
  })

  it('two jobs on the same MKV run one after the other', async () => {
    let active = 0
    let peak = 0
    const mux = vi.fn(async (plan: { output: string }) => {
      peak = Math.max(peak, ++active)
      await new Promise((r) => setTimeout(r, 10))
      writeFileSync(plan.output, 'muxed')
      active--
      return { warnings: [] }
    })
    await Promise.all([
      muxStep(ctx(spec(), [], mux).ctx),
      muxStep(ctx(spec({ targetLang: 'es' }), [], mux).ctx)
    ])
    expect(mux).toHaveBeenCalledTimes(2)
    expect(peak).toBe(1)
  })

  it('probe refuses a track that is already the BakaSub translation into the target language', async () => {
    const c = ctx(spec(), [track(2, 'Brazilian Portuguese (BakaSub)')])
    await expect(probeStep(c.ctx)).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })

  it('checks free space on the directory of the final file', async () => {
    const spy = vi.spyOn(pathGuard, 'ensureFreeSpace')
    const c = ctx(spec({ outputDir: join(dir, 'elsewhere') }), [track(2, 'English', 'en')])
    await muxStep(c.ctx)
    expect(spy).toHaveBeenCalledWith(dir, expect.any(Number))
    spy.mockRestore()
  })
})
