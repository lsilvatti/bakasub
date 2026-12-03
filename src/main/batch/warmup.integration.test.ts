import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { Job } from '../../shared/ipc-contract'
import { BatchRepository } from '../database/repositories/batch.repository'
import { JobMemoryRepository } from '../database/repositories/job-memory.repository'
import { JobRepository } from '../database/repositories/job.repository'
import { openTestDatabase } from '../database/test-db'
import { JobManager } from '../jobs/job-manager'
import { JobRunner } from '../jobs/job-runner'
import type { StepDeps, SubtitleTranslator } from '../jobs/step-context'
import type { CatalogSnapshot, ModelInfo } from '../llm/model-catalog'
import type { ChatRequest, ChatResult } from '../llm/openrouter-client'
import { translateDocument, type TranslateDeps } from '../llm/translate-document'
import { JobMemoryService } from '../memory/job-memory.service'
import { Preflighter } from '../preflight/preflighter'
import { testPresetSource } from '../presets/test-presets'
import { BatchService } from './batch-service'

/**
 * Aquecimento do cache no lote, de ponta a ponta: Job Manager, runner, banco, Job Memory,
 * preflight e `translateDocument` reais; só o OpenRouter é falso (e lento, para os jobs se
 * sobreporem como na fila real).
 */

const MODEL: ModelInfo = {
  id: 'a/b',
  name: 'a/b',
  contextLength: 100_000,
  maxCompletionTokens: 8000,
  isModerated: false,
  pricing: { prompt: 0.000001, completion: 0.000002 },
  structuredOutputs: true,
  responseFormat: true
}

/** Abertura repetida em todos os episódios (frases longas: o hash não depende da fala anterior). */
const OPENING = [
  'The night sky is burning again.',
  'We run until the morning comes.',
  'Nobody can stop this song now.'
]
const srt = (lines: readonly string[]): string =>
  lines
    .map((l, i) => {
      const s = String(i + 1).padStart(2, '0')
      return `${i + 1}\n00:00:${s},000 --> 00:00:${s},800\n${l}\n`
    })
    .join('\n')

function targets(req: ChatRequest): string[] {
  const user = req.messages.find((m) => m.role === 'user')!.content
  const target = user.slice(user.indexOf('<target>'))
  const out: string[] = []
  for (const m of target.matchAll(/<line id="(\d+)">\n<source>(.*)<\/source>/g)) out.push(m[2])
  if (out.length === 0)
    for (const m of target.matchAll(/<line id="(\d+)">(.*)<\/line>/g)) out.push(m[2])
  return out
}

let t: Awaited<ReturnType<typeof openTestDatabase>>
let root: string
let jobs: JobManager
let batches: BatchService
/** Falas pedidas ao LLM, na ordem. */
let sent: string[]

function build(): void {
  const memory = new JobMemoryService(new JobMemoryRepository(t.db))
  const models = {
    find: async (id: string) => (id === MODEL.id ? MODEL : null),
    get: async (): Promise<CatalogSnapshot> => ({ models: [MODEL], fetchedAt: 0, offline: false })
  }
  const llm: TranslateDeps['llm'] = {
    chat: async (req: ChatRequest): Promise<ChatResult> => {
      const lines = targets(req)
      sent.push(...lines)
      await new Promise((r) => setTimeout(r, 30))
      const user = req.messages.find((m) => m.role === 'user')!.content
      const target = user.slice(user.indexOf('<target>'))
      const ids = [...target.matchAll(/<line id="(\d+)">/g)].map((m) => m[1])
      return {
        content: JSON.stringify(Object.fromEntries(ids.map((id, i) => [id, `PT ${lines[i]}`]))),
        finishReason: 'stop',
        generationId: 'gen',
        usage: { promptTokens: 10, completionTokens: 5, cachedTokens: 0, cost: 0.001 }
      }
    },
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
  let ids = 0
  jobs = new JobManager({
    repo: new JobRepository(t.db),
    runner: new JobRunner(deps),
    presets: testPresetSource(),
    workRoot: join(root, 'jobs'),
    concurrency: async () => 2,
    emit: () => undefined,
    newId: () => `job-${++ids}`
  })
  batches = new BatchService({
    batches: new BatchRepository(t.db),
    jobs,
    mkv: { probe: async () => ({}) as never },
    presets: testPresetSource(),
    preferredSourceLangs: async () => [],
    autoConfirmBelowUsd: async () => 1
  })
}

async function until(cond: () => Promise<boolean>, ms = 8000): Promise<void> {
  const end = Date.now() + ms
  while (!(await cond())) {
    if (Date.now() > end) throw new Error('timeout waiting for condition')
    await new Promise((r) => setTimeout(r, 5))
  }
}

beforeEach(async () => {
  t = await openTestDatabase()
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'bakasub-warmup-')))
  sent = []
  build()
  await jobs.init()
})
afterEach(async () => {
  await jobs.dispose(200)
  t.close()
})

describe('aquecimento do cache no lote', () => {
  it('o 2º episódio não manda ao LLM nenhuma fala que o 1º já traduziu', async () => {
    const ep1 = [...OPENING, 'Captain, the engine is failing.', 'Get the crew to the boats.']
    const ep2 = [...OPENING, 'The storm finally passed us by.', 'Count everyone on the shore.']
    // O 2º na frente na lista: a ordem do lote vem do nome do arquivo, não da lista.
    writeFileSync(join(root, 'Show - 02.en.srt'), srt(ep2))
    writeFileSync(join(root, 'Show - 01.en.srt'), srt(ep1))
    const batch = await batches.create({
      kind: 'translate',
      root: null,
      items: [{ path: join(root, 'Show - 02.en.srt') }, { path: join(root, 'Show - 01.en.srt') }],
      presetId: 'p-test',
      confirmBeforeTranslate: false
    })
    await until(async () => (await batches.get(batch.id)).state === 'finished')

    const done: Job[] = await batches.jobs(batch.id)
    expect(done.map((j) => j.status)).toEqual(['completed', 'completed'])
    // Cada fala foi ao LLM uma vez; a abertura, só pelo 1º episódio (que traduziu antes).
    expect([...sent].sort()).toEqual([...new Set([...ep1, ...ep2])].sort())
    expect(sent.slice(0, ep1.length).sort()).toEqual([...ep1].sort())
    const second = done.find((j) => j.source === 'Show - 02.en.srt')!
    expect(second.result?.cache).toMatchObject({ hits: OPENING.length })
  })
})
