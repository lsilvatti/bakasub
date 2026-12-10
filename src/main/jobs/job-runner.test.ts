import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import { AppError } from '../errors'
import { TranslationCancelled } from '../llm/translate-document'
import type { MkvInfo } from '../media/mkv-probe'
import type { Artifacts } from './artifacts'
import type { JobSpec } from './job-spec'
import { JobRunner, StepFailure, type RunHooks } from './job-runner'
import type { StepDeps, SubtitleTranslator } from './step-context'
import type { PreflightEstimate, JobResult } from '../../shared/ipc-contract'

const ASS = `[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,Hello there\n`
const SRT = `1\n00:00:01,000 --> 00:00:02,000\nHello there\n`
const VTT = `WEBVTT\n\n00:01.000 --> 00:02.000 align:start\n<v Bob>Tom &amp; Jerry\n`
const INFO: MkvInfo = {
  attachments: 0,
  subtitles: [
    { id: 2, codecId: 'S_TEXT/ASS', format: 'ass', language: 'en', default: true, forced: false },
    {
      id: 4,
      codecId: 'S_HDMV/PGS',
      format: null,
      unsupported: 'image-based',
      default: false,
      forced: false
    }
  ]
}
const usage = {
  requests: 1,
  promptTokens: 10,
  completionTokens: 5,
  cachedTokens: 0,
  cost: 0.01,
  costIncomplete: false
}

let root: string
let workDir: string
let outDir: string
let mkv: { probe: Mock; extract: Mock; mux: Mock }
let translator: { translate: Mock }
let ffmpeg: { ensureAvailable: Mock; extractSubtitles: Mock }

beforeEach(() => {
  threshold = 0
  freeQuota = undefined
  preflightRuns = 0
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'bakasub-runner-')))
  workDir = join(root, 'work')
  outDir = join(root, 'out')
  mkdirSync(workDir)
  mkdirSync(outDir)
  writeFileSync(join(root, 'ep01.mkv'), 'MKV-SOURCE')
  writeFileSync(join(root, 'ep01.en.srt'), SRT)
  writeFileSync(join(root, 'ep02.en.vtt'), VTT)
  writeFileSync(join(root, 'sub.pt-BR.ass'), ASS)
  writeFileSync(join(root, 'broken.ass'), '   ')
  mkv = {
    probe: vi.fn(async () => INFO),
    extract: vi.fn(
      async (
        _src: string,
        tracks: { output: string }[],
        opts?: { onProgress?: (f: number) => void }
      ) => {
        opts?.onProgress?.(1)
        for (const t of tracks) writeFileSync(t.output, ASS)
        return { warnings: [] }
      }
    ),
    mux: vi.fn(async (plan: { output: string; subtitles: unknown[] }) => {
      writeFileSync(plan.output, `MUXED ${JSON.stringify(plan.subtitles)}`)
      return { warnings: ['odd timestamps'] }
    })
  }
  writeFileSync(join(root, 'ep03.mp4'), 'MP4-SOURCE')
  ffmpeg = {
    ensureAvailable: vi.fn(async () => undefined),
    extractSubtitles: vi.fn(async (_src: string, tracks: { output: string }[]) => {
      for (const t of tracks) writeFileSync(t.output, SRT)
    })
  }
  translator = {
    translate: vi.fn(async (input) => ({
      doc: input.doc,
      failed: [],
      usage,
      cache: { hits: 0, misses: 1 },
      status: 'completed'
    }))
  }
})

const ESTIMATE = {
  model: { id: 'a/b', pricing: { prompt: 0, completion: 0 }, catalogFetchedAt: null },
  approximate: false,
  lines: { total: 1, cached: 0, toTranslate: 1, copies: 0, chunks: 1 },
  tokens: { input: { low: 100, high: 115 }, output: { low: 20, high: 23 } },
  cost: { low: 0.01, high: 0.02 }
}
let threshold: number
let freeQuota: PreflightEstimate['freeQuota']
let preflightRuns: number
const runner = (): JobRunner =>
  new JobRunner({
    mkv: mkv as unknown as StepDeps['mkv'],
    ffmpeg: ffmpeg as unknown as StepDeps['ffmpeg'],
    translator: translator as unknown as SubtitleTranslator,
    preflight: {
      run: async () => {
        preflightRuns++
        return {
          estimate: freeQuota ? { ...ESTIMATE, freeQuota } : ESTIMATE,
          coverage: { totals: {} } as never,
          misses: [{ hash: 'ab'.repeat(32), tokens: 7 }]
        }
      },
      autoConfirmBelowUsd: async () => threshold
    }
  })
const preset = {
  id: 'p1',
  name: 'P',
  mediaType: 'series' as const,
  model: 'a/b',
  glossary: [],
  temperature: 0.3,
  prompt: ''
}
const pipeline = (over: Partial<JobSpec> = {}): JobSpec =>
  ({
    kind: 'pipeline',
    source: join(root, 'ep01.mkv'),
    sourceSize: 10,
    outputDir: outDir,
    trackId: 2,
    preset,
    targetLang: 'pt-BR',
    setDefault: true,
    keepOriginalSubtitles: true,
    alsoWriteSubtitle: false,
    confirmBeforeTranslate: false,
    ...over
  }) as JobSpec

function hooks(signal = new AbortController().signal): RunHooks & {
  steps: string[]
  saved: Artifacts[]
} {
  const steps: string[] = []
  const saved: Artifacts[] = []
  return {
    steps,
    saved,
    signal,
    onStep: async (s: string) => {
      steps.push(s)
    },
    onArtifacts: async (a: Artifacts) => {
      saved.push(structuredClone(a))
    },
    onProgress: vi.fn()
  }
}

describe('JobRunner', () => {
  it('full pipeline: replaces source MKV, sets track language/name, and preserves mux warnings', async () => {
    const h = hooks()
    const r = await runner().run({ spec: pipeline(), artifacts: {}, workDir }, h)
    expect(h.steps).toEqual(['probe', 'extract', 'preflight', 'translate', 'mux'])
    expect(r.result.preflight?.decision).toBe('auto-confirmed')
    expect(r.status).toBe('completed-with-warnings')
    expect(r.result.outputs).toEqual([join(root, 'ep01.mkv')])
    expect(r.result.warnings).toEqual([{ code: 'tool', message: 'odd timestamps' }])
    expect(r.result.usage).toEqual(usage)
    expect(readFileSync(join(root, 'ep01.mkv'), 'utf8')).toContain('Brazilian Portuguese (BakaSub)')
    expect(mkv.mux.mock.calls[0][0]).toMatchObject({
      source: join(root, 'ep01.mkv'),
      sourceSubtitleTrackIds: [2, 4],
      dropSubtitleTrackIds: [],
      setDefault: true
    })
    expect(readdirSync(root).filter((f) => f.includes('partial'))).toEqual([])
    expect(readdirSync(outDir)).toEqual([])
    expect(translator.translate.mock.calls[0][0]).toMatchObject({
      sourceLang: 'en',
      targetLang: 'pt-BR'
    })
    expect(h.saved.at(-1)?.translate?.file.sha256).toMatch(/^[0-9a-f]{64}$/)
  })

  it('result cache records how many lines were filled via in-file repetition', async () => {
    translator.translate.mockImplementationOnce(async (input: { doc: unknown }) => ({
      doc: input.doc,
      failed: [],
      usage,
      cache: { hits: 4, misses: 5 },
      copies: 2,
      status: 'completed'
    }))
    const r = await runner().run({ spec: pipeline(), artifacts: {}, workDir }, hooks())
    expect(r.result.cache).toEqual({ hits: 4, misses: 5, copies: 2 })
  })

  it('pipeline with alsoWriteSubtitle writes the standalone subtitle as well', async () => {
    const r = await runner().run(
      { spec: pipeline({ alsoWriteSubtitle: true } as Partial<JobSpec>), artifacts: {}, workDir },
      hooks()
    )
    expect(r.result.outputs).toEqual([join(outDir, 'ep01.pt-BR.ass'), join(root, 'ep01.mkv')])
  })

  it('pipeline subtitle mode: writes only the sibling subtitle without muxing or remux space checks', async () => {
    const h = hooks()
    const r = await runner().run(
      { spec: pipeline({ outputMode: 'subtitle' } as Partial<JobSpec>), artifacts: {}, workDir },
      h
    )
    expect(h.steps).toEqual(['probe', 'extract', 'preflight', 'translate', 'write'])
    expect(mkv.mux).not.toHaveBeenCalled()
    expect(r.result.outputs).toEqual([join(outDir, 'ep01.pt-BR.ass')])
    expect(r.result.subtitle).toBe(join(outDir, 'ep01.pt-BR.ass'))
    expect(readdirSync(outDir)).toEqual(['ep01.pt-BR.ass'])
    expect(readFileSync(join(root, 'ep01.mkv'), 'utf8')).toBe('MKV-SOURCE')
  })

  it('pipeline subtitle mode: overwrites an existing file with the same name', async () => {
    writeFileSync(join(outDir, 'ep01.pt-BR.ass'), 'antiga')
    const spec = { outputMode: 'subtitle' } as Partial<JobSpec>
    const a = await runner().run({ spec: pipeline(spec), artifacts: {}, workDir }, hooks())
    expect(a.result.subtitle).toBe(join(outDir, 'ep01.pt-BR.ass'))
    expect(readFileSync(join(outDir, 'ep01.pt-BR.ass'), 'utf8')).not.toBe('antiga')
    expect(readdirSync(outDir)).toEqual(['ep01.pt-BR.ass'])
  })

  it('pipeline subtitle mode: resume reuses extract/translate and only rewrites the subtitle', async () => {
    const spec = pipeline({ outputMode: 'subtitle' } as Partial<JobSpec>)
    const first = hooks()
    await runner().run({ spec, artifacts: {}, workDir }, first)
    const done = first.saved.at(-1) as Artifacts
    mkv.extract.mockClear()
    translator.translate.mockClear()
    const h = hooks()
    const r = await runner().run({ spec, artifacts: done, workDir }, h)
    expect(mkv.extract).not.toHaveBeenCalled()
    expect(translator.translate).not.toHaveBeenCalled()
    expect(h.steps).toEqual(['write'])
    expect(r.result.subtitle).toBe(join(outDir, 'ep01.pt-BR.ass'))
    expect(readdirSync(outDir)).toEqual(['ep01.pt-BR.ass'])
  })

  it('pipeline subtitle mode: cancelling leaves no .partial files and does not touch the MKV', async () => {
    const ac = new AbortController()
    translator.translate.mockImplementationOnce(async () => {
      ac.abort()
      throw new DOMException('aborted', 'AbortError')
    })
    await runner()
      .run(
        { spec: pipeline({ outputMode: 'subtitle' } as Partial<JobSpec>), artifacts: {}, workDir },
        hooks(ac.signal)
      )
      .catch(() => undefined)
    expect(readdirSync(outDir)).toEqual([])
    expect(readFileSync(join(root, 'ep01.mkv'), 'utf8')).toBe('MKV-SOURCE')
  })

  it('extract player naming: uses <base>.<lang>.<ext> and numbers duplicate languages', async () => {
    mkv.probe.mockResolvedValue({
      attachments: 0,
      subtitles: [
        {
          id: 2,
          codecId: 'S_TEXT/ASS',
          format: 'ass',
          language: 'en',
          default: true,
          forced: false
        },
        {
          id: 3,
          codecId: 'S_TEXT/ASS',
          format: 'ass',
          language: 'en',
          default: false,
          forced: true
        },
        {
          id: 5,
          codecId: 'S_TEXT/ASS',
          format: 'ass',
          language: 'pt-BR',
          default: false,
          forced: false
        }
      ]
    })
    const spec = {
      kind: 'extract',
      source: join(root, 'ep01.mkv'),
      sourceSize: 10,
      outputDir: outDir,
      trackIds: [2, 3, 5],
      naming: 'player'
    } as JobSpec
    const r = await runner().run({ spec, artifacts: {}, workDir }, hooks())
    expect(r.result.outputs).toEqual([
      join(outDir, 'ep01.en.1.ass'),
      join(outDir, 'ep01.en.2.ass'),
      join(outDir, 'ep01.pt-BR.ass')
    ])
    // Re-extracting overwrites previous files.
    const again = await runner().run({ spec, artifacts: {}, workDir }, hooks())
    expect(again.result.outputs).toEqual(r.result.outputs)
    expect(readdirSync(outDir)).toHaveLength(3)
  })

  it('fails at probe for image-based subtitle tracks', async () => {
    const err = await runner()
      .run({ spec: pipeline({ trackId: 4 } as Partial<JobSpec>), artifacts: {}, workDir }, hooks())
      .catch((e) => e)
    expect(err).toBeInstanceOf(StepFailure)
    expect(err.step).toBe('probe')
    expect(err.cause).toMatchObject({ code: 'INVALID_INPUT' })
  })

  it('extract: names output files as <base>.<id>.<lang>.<ext>', async () => {
    const spec = {
      kind: 'extract',
      source: join(root, 'ep01.mkv'),
      sourceSize: 10,
      outputDir: outDir,
      trackIds: [2]
    } as JobSpec
    const r = await runner().run({ spec, artifacts: {}, workDir }, hooks())
    expect(r.result.outputs).toEqual([join(outDir, 'ep01.2.en.ass')])
    expect(r.status).toBe('completed')
  })

  it('standalone .srt translate: writes <base>.<lang>.srt and overwrites existing files', async () => {
    writeFileSync(join(outDir, 'ep01.pt-BR.srt'), 'já existe')
    const spec = {
      kind: 'translate',
      source: join(root, 'ep01.en.srt'),
      sourceSize: 1,
      outputDir: outDir,
      preset,
      targetLang: 'pt-BR',
      sourceLang: 'en',
      confirmBeforeTranslate: false
    } as JobSpec
    const r = await runner().run({ spec, artifacts: {}, workDir }, hooks())
    expect(r.result.outputs).toEqual([join(outDir, 'ep01.pt-BR.srt')])
    expect(readFileSync(r.result.outputs[0], 'utf8')).toBe(SRT)
  })

  it('forwards warmup extra laneShare to translator; omits it when hook is absent', async () => {
    writeFileSync(join(root, 'ep01.en.srt'), SRT)
    const spec = {
      kind: 'translate',
      source: join(root, 'ep01.en.srt'),
      sourceSize: 1,
      outputDir: outDir,
      preset,
      targetLang: 'pt-BR',
      sourceLang: 'en',
      confirmBeforeTranslate: false
    } as JobSpec
    const laneShare = vi.fn(async () => 3)
    await runner().run({ spec, artifacts: {}, workDir }, { ...hooks(), laneShare })
    expect(laneShare).toHaveBeenCalledTimes(1)
    expect(translator.translate.mock.calls[0][1]).toMatchObject({ laneShare: 3 })
    translator.translate.mockClear()
    await runner().run({ spec, artifacts: {}, workDir }, hooks())
    expect(translator.translate.mock.calls[0][1]).not.toHaveProperty('laneShare')
  })

  it('translate: includes term consistency report in result and logs without adding a warning', async () => {
    const lines = (texts: string[]): string =>
      texts.map((t, i) => `${i + 1}\n00:00:0${i},000 --> 00:00:0${i},900\n${t}\n`).join('\n')
    const SOURCE = ['Bro, wait!', 'Thanks, Bro.', 'Come on, Bro.', 'Nice one, Bro!', 'Go, Bro!']
    const TARGET = ['Mano, espera!', 'Valeu, mano.', 'Vamos, mano.', 'Boa, Bro!', 'Vai, Bro!']
    writeFileSync(join(root, 'bro.en.srt'), lines(SOURCE))
    const { srtFormat } = await import('../parsers')
    translator.translate.mockImplementationOnce(async () => ({
      doc: srtFormat.parse(lines(TARGET)),
      failed: [],
      usage,
      cache: { hits: 0, misses: 5 },
      status: 'completed'
    }))
    const info = vi.fn()
    const spec = {
      kind: 'translate',
      source: join(root, 'bro.en.srt'),
      sourceSize: 1,
      outputDir: outDir,
      preset,
      targetLang: 'pt-BR',
      sourceLang: 'en',
      confirmBeforeTranslate: false
    } as JobSpec
    const r = await new JobRunner({
      mkv: mkv as unknown as StepDeps['mkv'],
      ffmpeg: ffmpeg as unknown as StepDeps['ffmpeg'],
      translator: translator as unknown as SubtitleTranslator,
      preflight: {
        run: async () => ({ estimate: ESTIMATE, coverage: { totals: {} } as never, misses: [] }),
        autoConfirmBelowUsd: async () => 0
      },
      log: { info }
    }).run({ spec, artifacts: {}, workDir }, hooks())
    expect(r.status).toBe('completed')
    expect(r.result.consistency?.preset).toEqual({ id: 'p1', name: 'P' })
    expect(r.result.consistency?.terms.map((t) => [t.term, t.variants.map((v) => v.text)])).toEqual(
      [['Bro', ['mano', 'Bro']]]
    )
    expect(info).toHaveBeenCalledWith(expect.stringContaining('Bro: mano ×3, Bro ×2'))
  })

  it('standalone .vtt translate: writes .vtt preserving header and entities', async () => {
    const spec = {
      kind: 'translate',
      source: join(root, 'ep02.en.vtt'),
      sourceSize: 1,
      outputDir: outDir,
      preset,
      targetLang: 'pt-BR',
      sourceLang: 'en',
      confirmBeforeTranslate: false
    } as JobSpec
    const r = await runner().run({ spec, artifacts: {}, workDir }, hooks())
    expect(r.result.outputs).toEqual([join(outDir, 'ep02.pt-BR.vtt')])
    expect(readFileSync(r.result.outputs[0], 'utf8')).toBe(VTT)
  })

  it('mux: unreadable subtitle fails at validate before touching the MKV', async () => {
    const spec = {
      kind: 'mux',
      source: join(root, 'ep01.mkv'),
      sourceSize: 10,
      outputDir: outDir,
      subtitles: [
        { path: join(root, 'broken.ass'), size: 3, language: 'pt-BR', name: 'X', default: true }
      ],
      setDefault: true,
      keepOriginalSubtitles: true
    } as JobSpec
    const err = await runner()
      .run({ spec, artifacts: {}, workDir }, hooks())
      .catch((e) => e)
    expect(err.step).toBe('validate')
    expect(err.cause).toMatchObject({ code: 'INVALID_SUBTITLE' })
    expect(mkv.mux).not.toHaveBeenCalled()
  })

  it('retry resumes from the failed step when stored artifacts match', async () => {
    const first = hooks()
    translator.translate.mockRejectedValueOnce(
      Object.assign(new Error('LLM down'), { code: 'LLM_UNAVAILABLE' })
    )
    const err = await runner()
      .run({ spec: pipeline(), artifacts: {}, workDir }, first)
      .catch((e) => e)
    expect(err.step).toBe('translate')
    const artifacts = first.saved.at(-1)!

    const second = hooks()
    await runner().run({ spec: pipeline(), artifacts, workDir }, second)
    expect(second.steps).toEqual(['translate', 'mux'])
    expect(preflightRuns).toBe(1)
    expect(mkv.extract).toHaveBeenCalledTimes(1)
  })

  it('re-runs from the affected step when a stored artifact is modified', async () => {
    const first = hooks()
    translator.translate.mockRejectedValueOnce(new Error('x'))
    await runner()
      .run({ spec: pipeline(), artifacts: {}, workDir }, first)
      .catch(() => undefined)
    const artifacts = first.saved.at(-1)!
    writeFileSync(artifacts.extract!.files[0].path, 'mudou')
    const second = hooks()
    await runner().run({ spec: pipeline(), artifacts, workDir }, second)
    expect(second.steps).toEqual(['extract', 'preflight', 'translate', 'mux'])
  })

  it('removes .partial output when mux fails', async () => {
    mkv.mux.mockImplementationOnce(async (plan: { output: string }) => {
      writeFileSync(plan.output, 'meio')
      throw Object.assign(new Error('boom'), { code: 'MEDIA_TOOL_FAILED' })
    })
    const err = await runner()
      .run({ spec: pipeline(), artifacts: {}, workDir }, hooks())
      .catch((e) => e)
    expect(err.step).toBe('mux')
    expect(readdirSync(outDir)).toEqual([])
  })

  it('untranslated lines result in completed-with-warnings with failedLines', async () => {
    translator.translate.mockImplementationOnce(async (input: { doc: unknown }) => ({
      doc: input.doc,
      failed: [{ cueId: 1, reason: 'UNTRANSLATED_VALIDATION_FAILED', issues: [] }],
      usage,
      cache: { hits: 0, misses: 1 },
      status: 'completed-with-warnings'
    }))
    mkv.mux.mockImplementationOnce(async (plan: { output: string }) => {
      writeFileSync(plan.output, 'ok')
      return { warnings: [] }
    })
    const r = await runner().run({ spec: pipeline(), artifacts: {}, workDir }, hooks())
    expect(r.status).toBe('completed-with-warnings')
    expect(r.result.failedLines).toEqual([
      {
        cueId: 1,
        reason: 'UNTRANSLATED_VALIDATION_FAILED',
        excerpt: 'Hello there',
        location: { line: 6, endLine: 6, startMs: 1000, endMs: 2000 }
      }
    ])
  })

  it('line retry (pipeline both): replaces the previous subtitle and MKV in place', async () => {
    const spec = pipeline({ outputMode: 'both' } as Partial<JobSpec>)
    translator.translate.mockImplementationOnce(async (input: { doc: unknown }) => ({
      doc: input.doc,
      failed: [{ cueId: 1, reason: 'UNTRANSLATED_VALIDATION_FAILED', issues: [] }],
      usage,
      cache: { hits: 0, misses: 1 },
      status: 'completed-with-warnings'
    }))
    const h1 = hooks()
    const first = await runner().run({ spec, artifacts: {}, workDir }, h1)
    const [subtitle, mkvOut] = first.result.outputs
    expect(first.result.failedLines).toHaveLength(1)
    const before = h1.saved.at(-1)!

    // Mirrors `JobManager.retryLines`: previous translation becomes `patch.base` and downstream steps re-run.
    const basePath = join(workDir, 'patch-base.ass')
    writeFileSync(basePath, readFileSync(before.translate!.file.path))
    const { fileArtifact } = await import('./artifacts')
    const base = { ...(await fileArtifact(basePath)), format: 'ass' as const }
    translator.translate.mockImplementationOnce(async (input: { doc: { items: unknown[] } }) => ({
      doc: {
        ...input.doc,
        items: input.doc.items.map((i) =>
          (i as { kind: string }).kind === 'cue'
            ? { ...(i as object), nodes: [{ type: 'text', value: 'Olá', raw: 'Olá' }] }
            : i
        )
      },
      failed: [],
      usage,
      cache: { hits: 0, misses: 1 },
      status: 'completed'
    }))
    const h2 = hooks()
    const r = await runner().run(
      {
        spec,
        artifacts: {
          probe: before.probe,
          extract: before.extract,
          preconfirmed: true,
          patch: {
            base,
            cueIds: [1],
            previous: {
              status: 'completed-with-warnings',
              result: first.result,
              artifacts: before,
              subtitle,
              mkv: mkvOut
            }
          }
        },
        workDir
      },
      h2
    )
    expect(h2.steps).toEqual(['preflight', 'translate', 'write', 'mux'])
    expect(translator.translate.mock.calls[1][0].scope).toMatchObject({ cueIds: new Set([1]) })
    // Same output paths: no ` (2)` suffix and no leftover `.partial` files.
    expect(r.result.outputs).toEqual([subtitle, mkvOut])
    expect(mkvOut).toBe(join(root, 'ep01.mkv'))
    expect(readdirSync(outDir)).toEqual(['ep01.pt-BR.ass'])
    expect(readdirSync(root).filter((f) => f.includes('partial'))).toEqual([])
    expect(mkv.mux.mock.calls[1][0].output).toContain('bakasub-partial')
    expect(readFileSync(subtitle, 'utf8')).toContain(',,Olá')
    expect(r.status).toBe('completed-with-warnings') // mux warning still present
    expect(r.result).toMatchObject({
      failedLines: [],
      lineRetry: { lines: 1, translated: 1, usage },
      usage: first.result.usage
    })
    expect(h2.saved.at(-1)?.patch).toBeUndefined()
  })

  it('cancellation during translation throws StepFailure with accrued usage', async () => {
    translator.translate.mockRejectedValueOnce(new TranslationCancelled({ ...usage, cost: 0.2 }))
    const err = await runner()
      .run({ spec: pipeline(), artifacts: {}, workDir }, hooks())
      .catch((e) => e)
    expect(err).toBeInstanceOf(StepFailure)
    expect(err.cause).toBeInstanceOf(TranslationCancelled)
    expect(err.partial.usage.cost).toBe(0.2)
    expect(existsSync(join(outDir, 'ep01.pt-BR.mkv'))).toBe(false)
  })

  it('pauses in awaiting-confirmation before translating when confirmation is required', async () => {
    const h = hooks()
    const r = await runner().run(
      {
        spec: pipeline({ confirmBeforeTranslate: true } as Partial<JobSpec>),
        artifacts: {},
        workDir
      },
      h
    )
    expect(r.status).toBe('awaiting-confirmation')
    expect(h.steps).toEqual(['probe', 'extract', 'preflight'])
    expect(r.result.preflight).toMatchObject({
      decision: 'needs-confirmation',
      cost: { high: 0.02 }
    })
    expect(translator.translate).not.toHaveBeenCalled()

    // Once confirmed, resumes at translate without redoing extract or preflight.
    const artifacts = structuredClone(h.saved.at(-1)!)
    artifacts.preflight!.estimate.decision = 'confirmed'
    const h2 = hooks()
    const r2 = await runner().run(
      { spec: pipeline({ confirmBeforeTranslate: true } as Partial<JobSpec>), artifacts, workDir },
      h2
    )
    expect(h2.steps).toEqual(['translate', 'mux'])
    expect(r2.result.preflight?.decision).toBe('confirmed')
    expect(preflightRuns).toBe(1)
  })

  it('auto-confirms when estimated cost is below the configured threshold', async () => {
    threshold = 0.05
    const r = await runner().run(
      {
        spec: pipeline({ confirmBeforeTranslate: true } as Partial<JobSpec>),
        artifacts: {},
        workDir
      },
      hooks()
    )
    expect(r.result.preflight?.decision).toBe('auto-confirmed')
    expect(translator.translate).toHaveBeenCalled()
  })

  it('batch item: defers threshold decision to batch total and waits in awaiting-confirmation', async () => {
    threshold = 0.05
    const h = hooks()
    const r = await runner().run(
      {
        spec: pipeline({
          confirmBeforeTranslate: true,
          deferConfirmToBatch: true
        } as Partial<JobSpec>),
        artifacts: {},
        workDir
      },
      h
    )
    expect(r.status).toBe('awaiting-confirmation')
    expect(r.result.preflight?.decision).toBe('needs-confirmation')
    expect(translator.translate).not.toHaveBeenCalled()
    // Repeat keys stored so batch totals count duplicate lines once.
    expect(h.saved.at(-1)?.preflight?.repeats).toMatchObject({
      hashes: ['ab'.repeat(8)],
      tokens: [7]
    })
  })

  it('batch item without confirmation required does not store repeat keys', async () => {
    const h = hooks()
    const r = await runner().run(
      {
        spec: pipeline({
          confirmBeforeTranslate: false,
          deferConfirmToBatch: true
        } as Partial<JobSpec>),
        artifacts: {},
        workDir
      },
      h
    )
    expect(r.result.preflight?.decision).toBe('auto-confirmed')
    expect(h.saved.find((a) => a.preflight)?.preflight?.repeats).toBeUndefined()
    expect(h.saved.at(-1)?.preflight?.repeats).toBeUndefined()
  })

  it("batch item with memory 'skip' stores no repeat keys and is billed in full", async () => {
    const h = hooks()
    await runner().run(
      {
        spec: pipeline({
          confirmBeforeTranslate: true,
          deferConfirmToBatch: true,
          memory: 'skip'
        } as Partial<JobSpec>),
        artifacts: {},
        workDir
      },
      h
    )
    expect(h.saved.at(-1)?.preflight).toBeDefined()
    expect(h.saved.at(-1)?.preflight?.repeats).toBeUndefined()
  })

  it('threshold 0 (default): auto-confirms only zero-cost jobs', async () => {
    const run = (cost: { low: number; high: number }): ReturnType<JobRunner['run']> => {
      const r = new JobRunner({
        mkv: mkv as unknown as StepDeps['mkv'],
        ffmpeg: ffmpeg as unknown as StepDeps['ffmpeg'],
        translator: translator as unknown as SubtitleTranslator,
        preflight: {
          run: async () => ({
            estimate: { ...ESTIMATE, cost },
            coverage: { totals: {} } as never,
            misses: []
          }),
          autoConfirmBelowUsd: async () => 0
        }
      })
      return r.run(
        {
          spec: pipeline({ confirmBeforeTranslate: true } as Partial<JobSpec>),
          artifacts: {},
          workDir
        },
        hooks()
      )
    }
    expect((await run({ low: 0, high: 0 })).result.preflight?.decision).toBe('auto-confirmed')
    expect((await run({ low: 0.001, high: 0.002 })).status).toBe('awaiting-confirmation')
  })

  it('reestimate requested during review requires confirmation even below threshold', async () => {
    threshold = 0.05
    const h = hooks()
    const spec = pipeline({ confirmBeforeTranslate: true, memory: 'skip' } as Partial<JobSpec>)
    const first = await runner().run({ spec, artifacts: {}, workDir }, h)
    const reestimate = { ...h.saved.at(-1)!, reestimate: true as const }
    delete reestimate.preflight
    const h2 = hooks()
    const r = await runner().run({ spec, artifacts: reestimate, workDir }, h2)
    expect(first.result.preflight?.decision).toBe('auto-confirmed')
    expect(r.status).toBe('awaiting-confirmation')
    expect(r.result.preflight?.decision).toBe('needs-confirmation')
    expect(h2.saved.at(-1)?.reestimate).toBeUndefined()
  })

  it('retry of an already accepted estimate (preconfirmed) re-runs preflight without pausing again', async () => {
    const spec = pipeline({ confirmBeforeTranslate: true } as Partial<JobSpec>)
    const h = hooks()
    const r = await runner().run({ spec, artifacts: { preconfirmed: true }, workDir }, h)
    expect(preflightRuns).toBe(1)
    expect(r.result.preflight?.decision).toBe('confirmed')
    expect(translator.translate).toHaveBeenCalled()
    expect(h.saved.at(-1)?.preconfirmed).toBeUndefined()
  })

  it('preconfirmed does not bypass the insufficient free-quota warning', async () => {
    freeQuota = {
      tier: 'under-10',
      source: 'auto',
      limit: 50,
      used: 49,
      remaining: 1,
      requests: 2,
      enough: false
    }
    const spec = pipeline({ confirmBeforeTranslate: true } as Partial<JobSpec>)
    const r = await runner().run({ spec, artifacts: { preconfirmed: true }, workDir }, hooks())
    expect(r.status).toBe('awaiting-confirmation')
    expect(r.result.preflight?.decision).toBe('needs-confirmation')
  })

  it('forwards spec memory mode to preflight and translation', async () => {
    const calls: unknown[] = []
    const r = new JobRunner({
      mkv: mkv as unknown as StepDeps['mkv'],
      ffmpeg: ffmpeg as unknown as StepDeps['ffmpeg'],
      translator: translator as unknown as SubtitleTranslator,
      preflight: {
        run: async (input) => {
          calls.push(input.memory)
          return { estimate: ESTIMATE, coverage: { totals: {} } as never, misses: [] }
        },
        autoConfirmBelowUsd: async () => 0
      }
    })
    await r.run(
      { spec: pipeline({ memory: 'skip' } as Partial<JobSpec>), artifacts: {}, workDir },
      hooks()
    )
    expect(calls).toEqual(['skip'])
    expect(translator.translate.mock.calls.at(-1)![0]).toMatchObject({ memory: 'skip' })
  })

  it('requires confirmation when threshold is below high cost estimate', async () => {
    threshold = 0.015
    const r = await runner().run(
      {
        spec: pipeline({ confirmBeforeTranslate: true } as Partial<JobSpec>),
        artifacts: {},
        workDir
      },
      hooks()
    )
    expect(r.status).toBe('awaiting-confirmation')
  })

  it('insufficient free quota requires confirmation even below cost threshold and adds warning', async () => {
    threshold = 0.05
    freeQuota = {
      tier: 'under-10',
      source: 'auto',
      limit: 50,
      used: 49,
      remaining: 1,
      requests: 2,
      enough: false
    }
    const r = await runner().run(
      {
        spec: pipeline({ confirmBeforeTranslate: true } as Partial<JobSpec>),
        artifacts: {},
        workDir
      },
      hooks()
    )
    expect(r.status).toBe('awaiting-confirmation')
    expect(r.result.warnings).toContainEqual({ code: 'free-quota', requests: 2, remaining: 1 })
  })

  describe('media context (<media>) in System Prompt', () => {
    const MEDIA = {
      details: {
        provider: 'tmdb' as const,
        id: 21729,
        kind: 'series' as const,
        title: 'Gurren Lagann',
        genres: ['Animation'],
        synopsis: 'A young laborer escapes to the surface.'
      },
      episode: { season: 1, episode: 1, title: 'Bust Through the Heavens', synopsis: 'Simon.' }
    }
    const run = async (
      over: Partial<JobSpec>
    ): Promise<{
      artifacts: Artifacts
      warnings: JobResult['warnings']
      sent: string | undefined
    }> => {
      const h = hooks()
      const r = await runner().run({ spec: pipeline(over), artifacts: {}, workDir }, h)
      return {
        artifacts: h.saved.at(-1)!,
        warnings: r.result.warnings,
        sent: translator.translate.mock.calls[0]?.[0].media
      }
    }

    it('includes <media> in the saved System Prompt and forwards it to the translator when present', async () => {
      const { artifacts, warnings, sent } = await run({ media: MEDIA, notes: 'Bro = mano' })
      const p = artifacts.preflight!.prompt!
      expect(p.media).toEqual({ tmdb: true, episode: true, notes: true })
      expect(p.system).toContain('<media>\nTitle: Gurren Lagann, TV series')
      expect(p.system).toContain('Episode S01E01 "Bust Through the Heavens": Simon.')
      expect(p.system).toContain('Notes from the user:\nBro = mano')
      expect(p.systemTokens).toBeGreaterThan(0)
      expect(sent).toContain('Title: Gurren Lagann')
      expect(warnings).not.toContainEqual(expect.objectContaining({ code: 'media-not-sent' }))
    })

    it('omits <media> and warnings when no media context was requested', async () => {
      const { artifacts, warnings, sent } = await run({})
      const p = artifacts.preflight!.prompt!
      expect(p.media).toEqual({ tmdb: false, episode: false, notes: false })
      expect(p.system).not.toContain('<media>')
      expect(sent).toBeUndefined()
      expect(warnings).not.toContainEqual(expect.objectContaining({ code: 'media-not-sent' }))
    })

    it('warns and records the reason in prompt summary when requested media lookup failed', async () => {
      const why = 'NETWORK'
      const { artifacts, warnings, sent } = await run({ mediaUnavailable: why } as Partial<JobSpec>)
      const p = artifacts.preflight!.prompt!
      expect(p.media).toEqual({ tmdb: false, episode: false, notes: false, unavailable: why })
      expect(p.system).not.toContain('<media>')
      expect(sent).toBeUndefined()
      expect(warnings).toContainEqual({ code: 'media-not-sent', notesSent: false })
    })

    it('sends only user notes and flags notesSent in warning when media lookup failed', async () => {
      const why = 'NETWORK'
      const { artifacts, warnings, sent } = await run({
        mediaUnavailable: why,
        notes: "Kamina is Simon's bro"
      } as Partial<JobSpec>)
      expect(artifacts.preflight!.prompt!.system).toContain(
        "<media>\nKamina is Simon's bro\n</media>"
      )
      expect(sent).toBe("Kamina is Simon's bro")
      expect(warnings).toContainEqual({ code: 'media-not-sent', notesSent: true })
    })

    it('preserves media-not-sent warning after confirmation without re-running preflight', async () => {
      const spec = pipeline({
        confirmBeforeTranslate: true,
        mediaUnavailable: 'NETWORK'
      } as Partial<JobSpec>)
      const h = hooks()
      await runner().run({ spec, artifacts: {}, workDir }, h)
      const artifacts = structuredClone(h.saved.at(-1)!)
      artifacts.preflight!.estimate.decision = 'confirmed'
      const r2 = await runner().run({ spec, artifacts, workDir }, hooks())
      expect(r2.result.warnings).toContainEqual({ code: 'media-not-sent', notesSent: false })
    })
  })
})

describe('JobRunner with an MP4 source', () => {
  const MP4_INFO: MkvInfo = {
    mp4: true,
    attachments: 0,
    subtitles: [
      {
        id: 2,
        codecId: 'Timed Text',
        format: 'srt',
        streamId: 3,
        language: 'en',
        default: false,
        forced: false
      }
    ]
  }
  const EXTRACTED = { code: 'mp4-extracted' }
  const ORIGINALS = { code: 'mp4-originals' }
  const source = (): string => join(root, 'ep03.mp4')
  const mp4Pipeline = (over: Partial<JobSpec> = {}): JobSpec =>
    pipeline({ source: source(), ...over } as Partial<JobSpec>)

  beforeEach(() => {
    mkv.probe.mockImplementation(async () => MP4_INFO)
    mkv.mux.mockImplementation(async (plan: { output: string }) => {
      writeFileSync(plan.output, 'MUXED')
      return { warnings: [] }
    })
  })

  it('pipeline: ffmpeg extracts, the video written is an MKV and both losses are reported', async () => {
    const r = await runner().run({ spec: mp4Pipeline(), artifacts: {}, workDir }, hooks())
    expect(mkv.extract).not.toHaveBeenCalled()
    expect(ffmpeg.extractSubtitles).toHaveBeenCalledWith(
      source(),
      [{ streamId: 3, output: join(workDir, 'track-2.srt') }],
      { signal: expect.any(AbortSignal) }
    )
    // MP4 sources produce a sibling MKV while leaving the original MP4 intact.
    expect(r.result.outputs).toEqual([join(root, 'ep03.mkv')])
    expect(r.result.warnings).toEqual([EXTRACTED, ORIGINALS])
    expect(r.status).toBe('completed-with-warnings')
    expect(readFileSync(source(), 'utf8')).toBe('MP4-SOURCE')
  })

  it('extract: SRT next to the video, with the extraction warning only', async () => {
    const spec = {
      kind: 'extract',
      source: source(),
      sourceSize: 10,
      outputDir: outDir,
      trackIds: [2],
      naming: 'player'
    } as JobSpec
    const r = await runner().run({ spec, artifacts: {}, workDir }, hooks())
    expect(r.result.outputs).toEqual([join(outDir, 'ep03.en.srt')])
    expect(r.result.warnings).toEqual([EXTRACTED])
  })

  it('without ffmpeg the job stops at the first step, before any work', async () => {
    ffmpeg.ensureAvailable.mockRejectedValue(new AppError('FFMPEG_MISSING', 'ffmpeg'))
    const h = hooks()
    const err = await runner()
      .run({ spec: mp4Pipeline(), artifacts: {}, workDir }, h)
      .catch((e: unknown) => e as StepFailure)
    expect(err).toBeInstanceOf(StepFailure)
    expect((err as StepFailure).step).toBe('probe')
    expect((err as StepFailure).cause).toMatchObject({ code: 'FFMPEG_MISSING' })
    expect(translator.translate).not.toHaveBeenCalled()
    expect(readdirSync(outDir)).toEqual([])
  })

  it('the extraction warning survives the pause for confirmation', async () => {
    const spec = mp4Pipeline({ confirmBeforeTranslate: true } as Partial<JobSpec>)
    const h = hooks()
    const paused = await runner().run({ spec, artifacts: {}, workDir }, h)
    expect(paused.status).toBe('awaiting-confirmation')
    expect(paused.result.warnings).toEqual([EXTRACTED])
    const artifacts = structuredClone(h.saved.at(-1)!)
    artifacts.preflight!.estimate.decision = 'confirmed'
    const r = await runner().run({ spec, artifacts, workDir }, hooks())
    expect(r.result.warnings).toEqual([EXTRACTED, ORIGINALS])
  })

  it('mux without the original subtitles: no ffmpeg needed and nothing lost', async () => {
    const spec = {
      kind: 'mux',
      source: source(),
      sourceSize: 10,
      outputDir: outDir,
      subtitles: [
        {
          path: join(root, 'ep01.en.srt'),
          size: 5,
          language: 'en',
          name: 'English',
          default: true
        }
      ],
      setDefault: true,
      keepOriginalSubtitles: false
    } as JobSpec
    const r = await runner().run({ spec, artifacts: {}, workDir }, hooks())
    expect(ffmpeg.ensureAvailable).not.toHaveBeenCalled()
    expect(r.result.outputs).toEqual([join(root, 'ep03.mkv')])
    expect(r.result.warnings).toEqual([])
    const keeping = await runner().run(
      { spec: { ...spec, keepOriginalSubtitles: true } as JobSpec, artifacts: {}, workDir },
      hooks()
    )
    expect(keeping.result.warnings).toEqual([ORIGINALS])
    expect(ffmpeg.ensureAvailable).not.toHaveBeenCalled()
  })

  it('external subtitle over an MP4: no ffmpeg and no extraction warning', async () => {
    const path = join(root, 'ep01.en.srt')
    const spec = mp4Pipeline({
      trackId: undefined,
      externalSubtitle: { path, size: 5, format: 'srt', includeInMux: false }
    } as Partial<JobSpec>)
    const r = await runner().run({ spec, artifacts: {}, workDir }, hooks())
    expect(ffmpeg.ensureAvailable).not.toHaveBeenCalled()
    expect(r.result.warnings).toEqual([ORIGINALS])
  })

  it('cancelling the job cancels the extraction signal', async () => {
    const ac = new AbortController()
    let received: AbortSignal | undefined
    ffmpeg.extractSubtitles.mockImplementationOnce(
      async (_s: string, _t: unknown, opts: { signal: AbortSignal }) => {
        received = opts.signal
        ac.abort()
        throw new AppError('CANCELLED', 'x')
      }
    )
    await expect(
      runner().run({ spec: mp4Pipeline(), artifacts: {}, workDir }, hooks(ac.signal))
    ).rejects.toMatchObject({ step: 'extract' })
    expect(received?.aborted).toBe(true)
  })
})
