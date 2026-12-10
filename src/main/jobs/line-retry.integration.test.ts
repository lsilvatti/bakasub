import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Job, JobCreateRequest, JobProgressEvent } from '../../shared/ipc-contract'
import { JobMemoryRepository } from '../database/repositories/job-memory.repository'
import { JobRepository } from '../database/repositories/job.repository'
import { openTestDatabase } from '../database/test-db'
import type { CatalogSnapshot, ModelInfo } from '../llm/model-catalog'
import type { ChatRequest, ChatResult } from '../llm/openrouter-client'
import { translateDocument, type TranslateDeps } from '../llm/translate-document'
import { JobMemoryService } from '../memory/job-memory.service'
import { Preflighter } from '../preflight/preflighter'
import { testPresetSource } from '../presets/test-presets'
import { JobManager } from './job-manager'
import { JobRunner } from './job-runner'
import type { StepDeps, SubtitleTranslator } from './step-context'

/**
 * End-to-end retry of lines left untranslated: real JobManager, runner, DB, Job Memory, preflight,
 * and `translateDocument`; only OpenRouter is mocked.
 */

const model = (id: string): ModelInfo => ({
  id,
  name: id,
  contextLength: 100_000,
  maxCompletionTokens: 8000,
  isModerated: false,
  pricing: { prompt: 0.000001, completion: 0.000002 },
  structuredOutputs: true,
  responseFormat: true
})
const MODELS = [model('a/b'), model('c/d')]

/** Ten lines (the failure threshold allows one). Line 3 has a tag: a model that drops it is rejected. */
const LINES = [
  'Good morning.',
  'Where is everyone?',
  'Say <i>hello</i> to them.',
  'I will be late today.',
  'The train left early.',
  'We need a new plan.',
  'Nobody told me that.',
  'Call me when you arrive.',
  'This is the last one.',
  'See you tomorrow.'
]
const SRT = LINES.map((l, i) => {
  const s = String(i + 1).padStart(2, '0')
  return `${i + 1}\n00:00:${s},000 --> 00:00:${s},800\n${l}\n`
}).join('\n')

/** IDs requested in `<target>` (translation) or `<source>` (repair). */
function targets(req: ChatRequest): Map<number, string> {
  const user = req.messages.find((m) => m.role === 'user')!.content
  const target = user.slice(user.indexOf('<target>'))
  const out = new Map<number, string>()
  for (const m of target.matchAll(/<line id="(\d+)">\n<source>(.*)<\/source>/g))
    out.set(Number(m[1]), m[2])
  if (out.size === 0)
    for (const m of target.matchAll(/<line id="(\d+)">(.*)<\/line>/g)) out.set(Number(m[1]), m[2])
  return out
}

let t: Awaited<ReturnType<typeof openTestDatabase>>
let root: string
let source: string
let memory: JobMemoryService
let manager: JobManager
let events: JobProgressEvent[]
/** LLM requests in order, with their model. */
let calls: { model: string; ids: number[] }[]
/** Model drops the tag on line 3 (triggers validation failure). */
let breakLine3: boolean
/** Hangs a call until aborted (simulates mid-flight cancellation/shutdown). */
let hang: boolean
let ids: number

const chat = async (req: ChatRequest, signal?: AbortSignal): Promise<ChatResult> => {
  const lines = targets(req)
  calls.push({ model: req.model, ids: [...lines.keys()] })
  if (hang)
    await new Promise((_, reject) =>
      signal?.addEventListener('abort', () => reject(signal.reason ?? new Error('aborted')))
    )
  const out = Object.fromEntries(
    [...lines].map(([id, p]) => [
      id,
      breakLine3 && id === 3 ? `PT ${p.replace(/<[^>]*>/g, '')}` : `PT ${p}`
    ])
  )
  return {
    content: JSON.stringify(out),
    finishReason: 'stop',
    generationId: 'gen',
    usage: { promptTokens: 10, completionTokens: 5, cachedTokens: 0, cost: 0.001 }
  }
}

function build(): JobManager {
  const models = {
    find: async (id: string) => MODELS.find((m) => m.id === id) ?? null,
    get: async (): Promise<CatalogSnapshot> => ({ models: MODELS, fetchedAt: 0, offline: false })
  }
  const llm: TranslateDeps['llm'] = {
    chat: (req, signal) => chat(req, signal),
    generationCost: async () => ({ cost: 0.001, promptTokens: 1, completionTokens: 1 })
  }
  const translator: SubtitleTranslator = {
    translate: (input, opts) =>
      translateDocument(input, { llm, memory, models, sleep: async () => undefined }, opts)
  }
  const deps: StepDeps = {
    mkv: {} as StepDeps['mkv'],
    ffmpeg: {} as StepDeps['ffmpeg'],
    translator,
    preflight: {
      run: (input, signal) => new Preflighter({ models, memory }).run(input, signal),
      autoConfirmBelowUsd: async () => 1
    }
  }
  return new JobManager({
    repo: new JobRepository(t.db),
    runner: new JobRunner(deps),
    presets: testPresetSource(),
    workRoot: join(root, 'jobs'),
    concurrency: async () => 1,
    emit: (e) => events.push(e),
    newId: () => `job-${++ids}`
  })
}

async function until(cond: () => Promise<boolean>, ms = 5000): Promise<void> {
  const end = Date.now() + ms
  while (!(await cond())) {
    if (Date.now() > end) throw new Error('timeout waiting for condition')
    await new Promise((r) => setTimeout(r, 5))
  }
}
const status = (id: string, s: Job['status']): Promise<void> =>
  until(async () => (await manager.get(id)).status === s)

const request = (): JobCreateRequest => ({
  kind: 'translate',
  source,
  presetId: 'p-test',
  confirmBeforeTranslate: false
})

/** Translates the file with line 3 rejected: starting point for all cases. */
async function translatedWithOneFailure(): Promise<{ job: Job; output: string; before: string }> {
  breakLine3 = true
  const created = await manager.create(request())
  await status(created.id, 'completed-with-warnings')
  const job = await manager.get(created.id)
  const output = job.result!.subtitle!
  breakLine3 = false
  calls = []
  return { job, output, before: readFileSync(output, 'utf8') }
}

beforeEach(async () => {
  t = await openTestDatabase()
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'bakasub-retry-lines-')))
  source = join(root, 'ep01.en.srt')
  writeFileSync(source, SRT)
  memory = new JobMemoryService(new JobMemoryRepository(t.db))
  events = []
  calls = []
  breakLine3 = false
  hang = false
  ids = 0
  manager = build()
  await manager.init()
})
afterEach(async () => {
  await manager.dispose(200)
  t.close()
})

describe('jobs:retry-lines', () => {
  it('estimates and sends only failed lines while leaving the rest of the file unchanged', async () => {
    const { job, output, before } = await translatedWithOneFailure()
    expect(job.result!.failedLines!.map((f) => f.cueId)).toEqual([3])
    expect(before).toContain('Say <i>hello</i> to them.')

    await manager.retryLines(job.id)
    await status(job.id, 'awaiting-confirmation')
    // Cost is shown beforehand: the estimate counts only the failed line.
    const review = await manager.preflight(job.id)
    expect(review!.estimate).toMatchObject({
      lineRetry: true,
      decision: 'needs-confirmation',
      lines: { total: 1, toTranslate: 1, cached: 0, skipped: 0, untranslated: 0 }
    })
    expect(calls).toEqual([])

    await manager.confirm(job.id)
    await status(job.id, 'completed')
    expect(calls.flatMap((c) => c.ids)).toEqual([3])

    const after = readFileSync(output, 'utf8')
    const expected = before.replace('Say <i>hello</i> to them.', 'PT Say <i>hello</i> to them.')
    expect(after).toBe(expected)

    const done = await manager.get(job.id)
    expect(done.result).toMatchObject({
      subtitle: output,
      outputs: [output],
      failedLines: [],
      lineRetry: { lines: 1, translated: 1, usage: { requests: 1 } },
      // Cost and counts from the original file translation remain unchanged.
      usage: job.result!.usage,
      cache: job.result!.cache,
      preflight: job.result!.preflight
    })
  })

  it('stores retried line in Job Memory so retranslating the file hits cache without calling the LLM', async () => {
    const { job } = await translatedWithOneFailure()
    await manager.retryLines(job.id)
    await status(job.id, 'awaiting-confirmation')
    await manager.confirm(job.id)
    await status(job.id, 'completed')

    calls = []
    const again = await manager.create(request())
    await status(again.id, 'completed')
    expect(calls).toEqual([])
    expect((await manager.get(again.id)).result!.cache).toMatchObject({ hits: 10, misses: 0 })
  })

  it('uses the chosen model override for both preflight estimate and translation', async () => {
    const { job } = await translatedWithOneFailure()
    await manager.retryLines(job.id, 'c/d')
    await status(job.id, 'awaiting-confirmation')
    expect((await manager.preflight(job.id))!.estimate.model.id).toBe('c/d')
    await manager.confirm(job.id)
    await status(job.id, 'completed')
    expect(calls).toEqual([{ model: 'c/d', ids: [3] }])
    expect((await manager.get(job.id)).translation?.model).toBe('c/d')
  })

  it('cancelling during confirmation restores the previous result without modifying the file', async () => {
    const { job, output, before } = await translatedWithOneFailure()
    await manager.retryLines(job.id)
    await status(job.id, 'awaiting-confirmation')
    const back = await manager.cancel(job.id)
    expect(back.status).toBe('completed-with-warnings')
    expect(back.result).toEqual(job.result)
    expect(readFileSync(output, 'utf8')).toBe(before)
    expect(calls).toEqual([])

    // Retrying again afterwards still works.
    await manager.retryLines(job.id)
    await status(job.id, 'awaiting-confirmation')
    await manager.confirm(job.id)
    await status(job.id, 'completed')
    expect(readFileSync(output, 'utf8')).toContain('PT Say <i>hello</i> to them.')
  })

  it('cancelling mid-translation leaves the file intact and restores the previous result', async () => {
    const { job, output, before } = await translatedWithOneFailure()
    await manager.retryLines(job.id)
    await status(job.id, 'awaiting-confirmation')
    hang = true
    await manager.confirm(job.id)
    await until(async () => calls.length > 0)
    const back = await manager.cancel(job.id)
    expect(back.status).toBe('completed-with-warnings')
    expect(back.result!.failedLines).toEqual(job.result!.failedLines)
    expect(back.result!.outputs).toEqual(job.result!.outputs)
    expect(readFileSync(output, 'utf8')).toBe(before)
  })

  it('shutting down mid-flight marks job interrupted with file intact and allows retry to finish', async () => {
    const { job, output, before } = await translatedWithOneFailure()
    await manager.retryLines(job.id)
    await status(job.id, 'awaiting-confirmation')
    hang = true
    await manager.confirm(job.id)
    await until(async () => calls.length > 0)
    await manager.dispose(1000)

    hang = false
    calls = []
    manager = build()
    await manager.init()
    const stopped = await manager.get(job.id)
    expect(stopped.status).toBe('interrupted')
    // Previous result still lists the outputs.
    expect(stopped.result!.outputs).toEqual(job.result!.outputs)
    expect(readFileSync(output, 'utf8')).toBe(before)

    await manager.retry(job.id)
    await status(job.id, 'completed')
    expect(calls.flatMap((c) => c.ids)).toEqual([3])
    expect(readFileSync(output, 'utf8')).toBe(
      before.replace('Say <i>hello</i> to them.', 'PT Say <i>hello</i> to them.')
    )
  })

  it('rejects jobs without failed lines or whose base translation is no longer stored', async () => {
    const other = join(root, 'ep02.en.srt')
    writeFileSync(other, '1\n00:00:01,000 --> 00:00:02,000\nAll good here.\n')
    const ok = await manager.create({ ...request(), source: other })
    await status(ok.id, 'completed')
    await expect(manager.retryLines(ok.id)).rejects.toMatchObject({ code: 'JOB_INVALID_STATE' })

    const { job } = await translatedWithOneFailure()
    // Workdir purged (older than 7 days): base translation no longer exists.
    rmSync(join(root, 'jobs', job.id), { recursive: true, force: true })
    await expect(manager.retryLines(job.id)).rejects.toMatchObject({ code: 'JOB_INVALID_STATE' })
  })
})
