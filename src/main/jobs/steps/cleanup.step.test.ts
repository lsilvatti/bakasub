/**
 * Limpeza antes da tradução, de ponta a ponta: runner, steps, preflight, tradução e Job Memory
 * reais; só o LLM e o mkvtoolnix são falsos.
 */
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest'
import type { SubtitleCleanupOptions } from '../../../shared/ipc-contract'
import { JobMemoryRepository } from '../../database/repositories/job-memory.repository'
import { openTestDatabase } from '../../database/test-db'
import type { ModelInfo } from '../../llm/model-catalog'
import type { ChatRequest } from '../../llm/openrouter-client'
import { translateDocument } from '../../llm/translate-document'
import { JobMemoryService } from '../../memory/job-memory.service'
import { cuePlainText } from '../../parsers'
import { Preflighter, type PreflightInput } from '../../preflight/preflighter'
import type { JobSpec } from '../job-spec'
import { JobRunner, type RunHooks, type RunOutcome } from '../job-runner'
import type { StepDeps, SubtitleTranslator } from '../step-context'

const MODEL: ModelInfo = {
  id: 'a/b',
  name: 'A',
  contextLength: null,
  maxCompletionTokens: null,
  isModerated: false,
  pricing: { prompt: 0.000001, completion: 0.000002 },
  structuredOutputs: false,
  responseFormat: true,
  tokenizer: 'GPT'
}

const HI: SubtitleCleanupOptions = {
  hearingImpaired: true,
  keepLyrics: true,
  removeTags: false,
  removeEmoji: false
}
const ALL: SubtitleCleanupOptions = { ...HI, removeTags: true, removeEmoji: true }

const timing = (n: number, sep: string): string => {
  const s = String(n * 2).padStart(2, '0')
  const e = String(n * 2 + 1).padStart(2, '0')
  return `00:00:${s}${sep}000 --> 00:00:${e}${sep}000`
}
const srt = (...texts: string[]): string =>
  texts.map((t, i) => `${i + 1}\n${timing(i + 1, ',')}\n${t}\n`).join('\n')

/** Falas 1, 3 e 5 saem; 2 e 4 mudam; as demais ficam como estão. Ids restantes com buracos. */
const DIRTY = srt(
  '[door slams]',
  'JOHN: I told you, Bro, we are done.',
  '😀',
  '<i>Come on, Bro, tell me.</i>',
  '(sighs)',
  'I miss you, Bro, a lot.',
  'This is for you, Bro.',
  'Where are you, Bro?'
)
const CLEANED_TEXTS = [
  'I told you, Bro, we are done.',
  'Come on, Bro, tell me.',
  'I miss you, Bro, a lot.',
  'This is for you, Bro.',
  'Where are you, Bro?'
]
const TRANSLATIONS: Record<string, string> = {
  'I told you, Bro, we are done.': 'Eu te disse, mano, acabou.',
  'Come on, Bro, tell me.': 'Vai, mano, me conta.',
  'I miss you, Bro, a lot.': 'Sinto sua falta, mano.',
  'This is for you, Bro.': 'Isso é para você, Bro.',
  'Where are you, Bro?': 'Cadê você, Bro?'
}

let t: Awaited<ReturnType<typeof openTestDatabase>>
let memory: JobMemoryService
let root: string
let outDir: string
let runs: number
let llmCalls: ChatRequest[]
let preflightRun: Mock<(input: PreflightInput) => void>
let translatorRun: Mock
let mkv: { probe: Mock; extract: Mock; mux: Mock }
let extracted: string

beforeEach(async () => {
  t = await openTestDatabase()
  memory = new JobMemoryService(new JobMemoryRepository(t.db))
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'bakasub-cleanup-')))
  outDir = join(root, 'out')
  mkdirSync(outDir)
  writeFileSync(join(root, 'ep01.mkv'), 'MKV-SOURCE')
  runs = 0
  llmCalls = []
  preflightRun = vi.fn()
  extracted = DIRTY
  mkv = {
    probe: vi.fn(async () => ({
      attachments: 0,
      subtitles: [{ id: 2, codecId: 'S_TEXT/UTF8', format: 'srt', default: true, forced: false }]
    })),
    extract: vi.fn(async (_src: string, tracks: { output: string }[]) => {
      for (const track of tracks) writeFileSync(track.output, extracted)
      return { warnings: [] }
    }),
    mux: vi.fn(async (plan: { output: string }) => {
      writeFileSync(plan.output, 'muxed')
      return { warnings: [] }
    })
  }
  translatorRun = vi.fn((...[input, opts]: Parameters<SubtitleTranslator['translate']>) =>
    translateDocument(
      input,
      {
        llm: {
          chat: async (req) => {
            llmCalls.push(req)
            const user = req.messages.find((m) => m.role === 'user')!.content
            const target = user.slice(user.indexOf('<target>'))
            const lines = [...target.matchAll(/<line id="(\d+)"[^>]*>([\s\S]*?)<\/line>/g)]
            return {
              content: JSON.stringify(
                Object.fromEntries(lines.map((m) => [m[1], TRANSLATIONS[m[2]] ?? `PT ${m[2]}`]))
              ),
              finishReason: 'stop',
              generationId: 'g',
              usage: { promptTokens: 1, completionTokens: 1, cachedTokens: 0, cost: 0 }
            }
          },
          generationCost: async () => null
        },
        memory,
        models: { find: async () => MODEL },
        random: () => 1,
        sleep: async () => undefined
      },
      opts
    )
  )
})
afterEach(() => t.close())

const preset = {
  id: 'p1',
  name: 'P',
  mediaType: 'series' as const,
  model: 'a/b',
  glossary: [],
  temperature: 0.3,
  prompt: ''
}

function translateSpec(file: string, content: string, cleanup?: SubtitleCleanupOptions): JobSpec {
  const source = join(root, file)
  writeFileSync(source, content)
  return {
    kind: 'translate',
    source,
    sourceSize: Buffer.byteLength(content),
    outputDir: outDir,
    preset,
    targetLang: 'pt-BR',
    sourceLang: 'en',
    overwrite: true,
    confirmBeforeTranslate: false,
    ...(cleanup ? { cleanup } : {})
  }
}

function pipelineSpec(over: object): JobSpec {
  return {
    kind: 'pipeline',
    source: join(root, 'ep01.mkv'),
    sourceSize: 10,
    outputDir: outDir,
    preset,
    targetLang: 'pt-BR',
    sourceLang: 'en',
    setDefault: true,
    keepOriginalSubtitles: true,
    outputMode: 'both',
    confirmBeforeTranslate: false,
    ...over
  } as JobSpec
}

async function run(spec: JobSpec): Promise<RunOutcome & { workDir: string }> {
  const workDir = join(root, `work-${++runs}`)
  mkdirSync(workDir)
  const preflighter = new Preflighter({
    models: {
      find: async () => MODEL,
      get: async () => ({ models: [MODEL], fetchedAt: 5, offline: false })
    },
    memory
  })
  const runner = new JobRunner({
    mkv: mkv as unknown as StepDeps['mkv'],
    ffmpeg: {} as StepDeps['ffmpeg'],
    translator: { translate: translatorRun } as unknown as SubtitleTranslator,
    preflight: {
      run: (input, signal) => {
        preflightRun(input)
        return preflighter.run(input, signal)
      },
      autoConfirmBelowUsd: async () => null
    }
  })
  const hooks: RunHooks = {
    signal: new AbortController().signal,
    onStep: async () => undefined,
    onArtifacts: async () => undefined,
    onProgress: () => undefined
  }
  const outcome = await runner.run({ spec, artifacts: {}, workDir }, hooks)
  return { ...outcome, workDir }
}

const textsOf = (input: Pick<PreflightInput, 'doc'>): string[] =>
  input.doc.items.flatMap((i) => (i.kind === 'cue' ? [cuePlainText(i)] : []))
const sentToModel = (): string => llmCalls.map((c) => JSON.stringify(c.messages)).join('\n')

describe('cleanup in a translate job', () => {
  it('estimate and translation get the same cleaned subtitle, and removed text is never sent', async () => {
    const r = await run(translateSpec('ep.en.srt', DIRTY, ALL))

    expect(textsOf(preflightRun.mock.calls[0][0])).toEqual(CLEANED_TEXTS)
    expect(textsOf(translatorRun.mock.calls[0][0])).toEqual(CLEANED_TEXTS)
    expect(r.status).toBe('completed')
    expect(r.result.preflight?.lines).toMatchObject({ total: 5, toTranslate: 5, skipped: 0 })
    expect(sentToModel()).not.toMatch(/door slams|sighs|JOHN:|😀|<i>/)
  })

  it('counts removed and changed lines in the estimate and in the result', async () => {
    const r = await run(translateSpec('ep.en.srt', DIRTY, ALL))

    expect(r.result.preflight?.cleanup).toEqual({ removedCues: 3, changedCues: 2 })
    expect(r.result.cleanup).toEqual({ removedCues: 3, changedCues: 2 })
  })

  it('writes the cleaned translation with its timecodes and never touches the source', async () => {
    const spec = translateSpec('ep.en.srt', DIRTY, ALL)
    const r = await run(spec)

    expect(readFileSync(r.result.outputs[0], 'utf8')).toBe(
      CLEANED_TEXTS.map(
        (text, i) => `${i + 1}\n${timing([2, 4, 6, 7, 8][i], ',')}\n${TRANSLATIONS[text]}\n`
      ).join('\n')
    )
    expect(readFileSync(spec.source, 'utf8')).toBe(DIRTY)
  })

  it('term consistency still compares each line with its own translation when ids have gaps', async () => {
    const r = await run(translateSpec('ep.en.srt', DIRTY, ALL))

    const [term] = r.result.consistency!.terms
    expect(term.term).toBe('Bro')
    expect(term.variants.map((v) => [v.text, v.cues])).toEqual([
      ['mano', 3],
      ['Bro', 2]
    ])
    expect(term.variants[1].examples.map((e) => [e.source, e.translation])).toEqual([
      ['This is for you, Bro.', 'Isso é para você, Bro.'],
      ['Where are you, Bro?', 'Cadê você, Bro?']
    ])
  })

  it('without cleanup nothing changes and no counts are reported', async () => {
    const r = await run(translateSpec('ep.en.srt', DIRTY))

    expect(textsOf(preflightRun.mock.calls[0][0])).toHaveLength(8)
    expect(textsOf(translatorRun.mock.calls[0][0])).toHaveLength(8)
    expect(r.result.preflight).not.toHaveProperty('cleanup')
    expect(r.result).not.toHaveProperty('cleanup')
    expect(readFileSync(r.result.outputs[0], 'utf8')).toContain('door slams')
  })

  it('keeps the Job Memory key: unchanged lines hit the cache with or without cleanup', async () => {
    await run(translateSpec('ep.en.srt', DIRTY))
    const cleaned = await run(translateSpec('ep.en.srt', DIRTY, ALL))

    // Só `JOHN:` muda o texto enviado: as tags em volta de uma fala inteira nunca foram enviadas.
    expect(cleaned.result.preflight?.lines).toMatchObject({ cached: 4, toTranslate: 1 })
    expect(cleaned.result.cache).toMatchObject({ hits: 4, misses: 1 })

    llmCalls = []
    const again = await run(translateSpec('ep.en.srt', DIRTY, ALL))
    expect(again.result.preflight?.lines).toMatchObject({ cached: 5, toTranslate: 0 })
    expect(llmCalls).toHaveLength(0)
  })

  it('renumbering after a removal is not a warning, but a numbering problem of the file is', async () => {
    const clean = await run(translateSpec('ep.en.srt', DIRTY, ALL))
    expect(clean.result.warnings).toEqual([])

    const gap = DIRTY.replace('\n8\n', '\n20\n')
    const broken = await run(translateSpec('gap.en.srt', gap, ALL))
    expect(broken.result.warnings).toEqual([{ code: 'auto-fixed', fixes: ['SRT_INDEX_GAP'] }])
  })

  it('cleans WebVTT, keeping the header and NOTE blocks', async () => {
    const vtt = `WEBVTT\n\nNOTE keep me\n\n${timing(1, '.')}\n[music]\n\n${timing(2, '.')} align:start\n<v Bob>(laughs) Hello there\n`
    const r = await run(translateSpec('ep.en.vtt', vtt, HI))

    expect(r.result.cleanup).toEqual({ removedCues: 1, changedCues: 1 })
    expect(readFileSync(r.result.outputs[0], 'utf8')).toBe(
      `WEBVTT\n\nNOTE keep me\n\n${timing(2, '.')} align:start\n<v Bob>PT Hello there\n`
    )
  })

  it('leaves ASS untouched', async () => {
    const ass = `[Script Info]\nScriptType: v4.00+\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:01.00,0:00:02.00,Default,,0,0,0,,[door slams] {\\i1}Hello there 😀\n`
    const r = await run(translateSpec('ep.en.ass', ass, ALL))

    expect(textsOf(translatorRun.mock.calls[0][0]).join('')).toContain('[door slams]')
    expect(r.result.cleanup).toEqual({ removedCues: 0, changedCues: 0 })
  })

  it('fails with its own code, before estimating, sending or writing, when no line would remain', async () => {
    const spec = translateSpec('ep.en.srt', srt('[door slams]', '(sighs)'), HI)
    const err = await run(spec).catch((e) => e)

    expect(err.step).toBe('preflight')
    expect(err.cause).toMatchObject({ code: 'CLEANUP_REMOVED_ALL' })
    expect(preflightRun).not.toHaveBeenCalled()
    expect(translatorRun).not.toHaveBeenCalled()
    expect(llmCalls).toHaveLength(0)
    expect(readdirSync(outDir)).toEqual([])
    expect(readdirSync(join(root, 'work-1'))).toEqual([])
  })
})

describe('cleanup in a pipeline job', () => {
  it('cleans the extracted track', async () => {
    const r = await run(pipelineSpec({ trackId: 2, cleanup: ALL }))

    expect(r.result.cleanup).toEqual({ removedCues: 3, changedCues: 2 })
    expect(textsOf(translatorRun.mock.calls[0][0])).toEqual(CLEANED_TEXTS)
    expect(readFileSync(r.result.subtitle!, 'utf8')).not.toContain('door slams')
  })

  it('embeds the original external subtitle unchanged next to the cleaned translation', async () => {
    const external = join(root, 'downloaded.srt')
    writeFileSync(external, DIRTY)
    const r = await run(
      pipelineSpec({
        cleanup: ALL,
        externalSubtitle: {
          path: external,
          size: Buffer.byteLength(DIRTY),
          format: 'srt',
          includeInMux: true
        }
      })
    )

    const { subtitles } = mkv.mux.mock.calls[0][0]
    expect(subtitles.map((s: { path: string }) => s.path)).toEqual([
      join(r.workDir, 'translated.srt'),
      external
    ])
    expect(readFileSync(external, 'utf8')).toBe(DIRTY)
    expect(readFileSync(subtitles[0].path, 'utf8')).not.toContain('door slams')
  })

  it('fails before the MKV is written when no line would remain', async () => {
    extracted = srt('[door slams]')
    const err = await run(pipelineSpec({ trackId: 2, cleanup: HI })).catch((e) => e)

    expect(err.cause).toMatchObject({ code: 'CLEANUP_REMOVED_ALL' })
    expect(mkv.mux).not.toHaveBeenCalled()
    expect(readdirSync(outDir)).toEqual([])
  })
})
