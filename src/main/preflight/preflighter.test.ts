import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { JobMemoryRepository } from '../database/repositories/job-memory.repository'
import { openTestDatabase } from '../database/test-db'
import type { ModelInfo } from '../llm/model-catalog'
import type { ChatRequest } from '../llm/openrouter-client'
import { translateDocument } from '../llm/translate-document'
import { JobMemoryService } from '../memory/job-memory.service'
import { srtFormat } from '../parsers/srt'
import { Preflighter } from './preflighter'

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
const doc = srtFormat.parse(
  '1\n00:00:01,000 --> 00:00:02,000\nHello there my friend.\n\n2\n00:00:03,000 --> 00:00:04,000\n♪♪\n'
)

let t: Awaited<ReturnType<typeof openTestDatabase>>
let memory: JobMemoryService
beforeEach(async () => {
  t = await openTestDatabase()
  memory = new JobMemoryService(new JobMemoryRepository(t.db))
})
afterEach(() => t.close())

const pf = (find = async (id: string) => (id === 'a/b' ? MODEL : null)): Preflighter =>
  new Preflighter({
    models: { find, get: async () => ({ models: [MODEL], fetchedAt: 5, offline: false }) },
    memory
  })

describe('Preflighter', () => {
  it('estimativa + cobertura (o que não vai ao LLM)', async () => {
    const r = await pf().run({
      doc,
      format: srtFormat,
      preset: { model: 'a/b', glossary: [], temperature: 0.3, prompt: '' },
      targetLang: 'pt-BR'
    })
    expect(r.estimate.lines).toEqual({
      total: 1,
      cached: 0,
      toTranslate: 1,
      copies: 0,
      chunks: 1,
      skipped: 1,
      untranslated: 0
    })
    expect(r.estimate.model.catalogFetchedAt).toBe(new Date(5).toISOString())
    expect(r.coverage.byReason).toEqual({ SKIPPED_NO_LETTERS: 1 })
  })
  it('a conta das falas fecha, também com blocos que o parser não leu', async () => {
    const broken = srtFormat.parse(
      [
        '1\n00:00:01,000 --> 00:00:02,000\nHello there my friend.',
        '2\n00:00:xx,000 --> 00:00:04,000\nBroken timing line',
        'Orphan text without any timing',
        '3\n00:00:05,000 --> 00:00:06,000\n♪♪',
        '4\n00:00:07,000 --> 00:00:08,000\nHello there my friend.'
      ].join('\n\n') + '\n'
    )
    const { estimate, coverage } = await pf().run({
      doc: broken,
      format: srtFormat,
      preset: { model: 'a/b', glossary: [], temperature: 0.3, prompt: '' },
      targetLang: 'pt-BR'
    })
    const l = estimate.lines
    expect(l.total).toBe(coverage.totals.translatable)
    expect(l).toMatchObject({ skipped: 1, untranslated: 2, copies: 1, toTranslate: 1 })
    expect(l.skipped! + l.untranslated! + l.cached + l.copies + l.toTranslate).toBe(
      coverage.totals.cues + coverage.totals.blocks
    )
  })

  it('modelo fora do catálogo: LLM_UNKNOWN_MODEL', async () => {
    await expect(
      pf().run({
        doc,
        format: srtFormat,
        preset: { model: 'x/y', glossary: [], temperature: 0.3, prompt: '' },
        targetLang: 'pt-BR'
      })
    ).rejects.toMatchObject({ code: 'LLM_UNKNOWN_MODEL' })
  })

  it('modelo free: compara as requisições previstas com a cota diária', async () => {
    const free = { ...MODEL, id: 'a/b:free' }
    const run = (remaining: number | null): ReturnType<Preflighter['run']> =>
      new Preflighter({
        models: {
          find: async () => free,
          get: async () => ({ models: [free], fetchedAt: 5, offline: false })
        },
        memory,
        freeQuota: {
          status: async () => ({
            tier: 'under-10',
            source: 'auto',
            limit: 50,
            used: remaining === null ? null : 50 - remaining,
            remaining
          })
        }
      }).run({
        doc,
        format: srtFormat,
        preset: { model: 'a/b:free', glossary: [], temperature: 0.3, prompt: '' },
        targetLang: 'pt-BR'
      })
    expect((await run(10)).estimate.freeQuota).toMatchObject({ requests: 2, enough: true })
    expect((await run(1)).estimate.freeQuota).toMatchObject({ requests: 2, enough: false })
    expect((await run(null)).estimate.freeQuota).toMatchObject({ enough: null })
  })

  it('modelo pago: nada de cota', async () => {
    const r = await new Preflighter({
      models: {
        find: async () => MODEL,
        get: async () => ({ models: [MODEL], fetchedAt: 5, offline: false })
      },
      memory,
      freeQuota: {
        status: async () => {
          throw new Error('não deveria consultar')
        }
      }
    }).run({
      doc,
      format: srtFormat,
      preset: { model: 'a/b', glossary: [], temperature: 0.3, prompt: '' },
      targetLang: 'pt-BR'
    })
    expect(r.estimate.freeQuota).toBeUndefined()
  })
})

describe('Preflighter e translateDocument: mesma chave do Job Memory', () => {
  const preset = { model: 'a/b', glossary: [], temperature: 0.3, prompt: 'Anime' }
  const calls: ChatRequest[] = []
  const translate = (mediaScope?: string): ReturnType<typeof translateDocument> =>
    translateDocument(
      {
        doc,
        format: srtFormat,
        preset,
        targetLang: 'pt-BR',
        ...(mediaScope ? { mediaScope } : {})
      },
      {
        llm: {
          chat: async (req) => {
            calls.push(req)
            const user = req.messages.find((m) => m.role === 'user')!.content
            const ids = [...user.slice(user.indexOf('<target>')).matchAll(/<line id="(\d+)">/g)]
            return {
              content: JSON.stringify(
                Object.fromEntries(ids.map((m) => [m[1], 'Olá, meu amigo.']))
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
      }
    )
  const cached = async (mediaScope?: string): Promise<number> =>
    (
      await pf().run({
        doc,
        format: srtFormat,
        preset,
        targetLang: 'pt-BR',
        ...(mediaScope ? { mediaScope } : {})
      })
    ).estimate.lines.cached

  it('o preflight prevê o hit que o job dá; outra obra é miss e outra chamada ao LLM', async () => {
    calls.length = 0
    await translate('tmdb:series:1')
    expect(await cached('tmdb:series:1')).toBe(1)
    expect(await cached('tmdb:series:2')).toBe(0)
    expect(await cached()).toBe(0)

    expect((await translate('tmdb:series:1')).cache).toEqual({ hits: 1, misses: 0 })
    expect(calls).toHaveLength(1)
    expect((await translate('tmdb:series:2')).cache).toEqual({ hits: 0, misses: 1 })
    expect(calls).toHaveLength(2)
    expect((await memory.stats()).rows).toBe(2)
  })

  it('falas em cache não entram na amostra; sem cache, voltam', async () => {
    const run = (memoryMode?: 'skip'): ReturnType<Preflighter['run']> =>
      pf().run({
        doc,
        format: srtFormat,
        preset,
        targetLang: 'pt-BR',
        ...(memoryMode ? { memory: memoryMode } : {})
      })
    expect((await run()).sample).toHaveLength(1)
    await translate()
    expect((await run()).sample).toEqual([])
    expect((await run('skip')).sample).toHaveLength(1)
  })

  it('expõe hash e tokens das falas que vão à IA (total do lote)', async () => {
    const run = (memoryMode?: 'skip'): ReturnType<Preflighter['run']> =>
      pf().run({
        doc,
        format: srtFormat,
        preset,
        targetLang: 'pt-BR',
        ...(memoryMode ? { memory: memoryMode } : {})
      })
    const cold = await run()
    expect(cold.misses).toHaveLength(cold.estimate.lines.toTranslate)
    expect(cold.misses[0].hash).toMatch(/^[0-9a-f]{64}$/)
    expect(cold.misses[0].tokens).toBeGreaterThan(0)
    // Determinístico: mesma chave a cada estimativa.
    expect((await run()).misses).toEqual(cold.misses)
    await translate()
    expect((await run()).misses).toEqual([])
    expect((await run('skip')).misses).toEqual(cold.misses)
  })

  it("memory 'skip': 0 hits e o mesmo custo cheio de um cache vazio", async () => {
    const run = (memoryMode?: 'use' | 'skip'): ReturnType<Preflighter['run']> =>
      pf().run({
        doc,
        format: srtFormat,
        preset,
        targetLang: 'pt-BR',
        ...(memoryMode ? { memory: memoryMode } : {})
      })
    const cold = (await run()).estimate
    expect(cold.memory).toBe('use')
    await translate()
    const warm = (await run('use')).estimate
    expect(warm.lines.cached).toBe(1)
    expect(warm.cost).toEqual({ low: 0, high: 0 })

    const skipped = (await run('skip')).estimate
    expect(skipped.memory).toBe('skip')
    expect(skipped.lines).toEqual({ ...cold.lines, cached: 0 })
    expect(skipped.tokens).toEqual(cold.tokens)
    expect(skipped.cost).toEqual(cold.cost)
    expect(skipped.cost!.high).toBeGreaterThan(0)
  })
})

describe('Preflighter: amostra de falas', () => {
  const run = (d: typeof doc, scope?: { cueIds: Set<number> }): ReturnType<Preflighter['run']> =>
    pf().run({
      doc: d,
      format: srtFormat,
      preset: { model: 'a/b', glossary: [], temperature: 0.3, prompt: '' },
      targetLang: 'pt-BR',
      ...(scope ? { scope: { cueIds: scope.cueIds, pinned: new Map() } } : {})
    })

  it('mostra só as falas que vão à IA (sem as sem texto)', async () => {
    const r = await run(doc)
    expect(r.sample).toEqual([
      {
        cueId: 1,
        line: 1,
        startMs: 1000,
        parts: [{ kind: 'text', text: 'Hello there my friend.' }]
      }
    ])
  })

  it('tradução parcial: só as falas do escopo', async () => {
    const two = srtFormat.parse(
      '1\n00:00:01,000 --> 00:00:02,000\nHello there my friend.\n\n2\n00:00:03,000 --> 00:00:04,000\nWhere are you going now?\n'
    )
    const r = await run(two, { cueIds: new Set([2]) })
    expect(r.sample?.map((l) => l.cueId)).toEqual([2])
  })
})
