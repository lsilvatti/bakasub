import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { JobMemoryRepository } from '../database/repositories/job-memory.repository'
import { openTestDatabase } from '../database/test-db'
import { JobMemoryService } from '../memory/job-memory.service'
import { analyzeCoverage, type SubtitleDocument } from '../parsers'
import { srtFormat } from '../parsers/srt'
import type { ModelInfo } from './model-catalog'
import { LlmError, type ChatRequest, type ChatResult } from './openrouter-client'
import type { LlmLog } from './llm-session'
import { MAX_CONTENT_ATTEMPTS } from './chunk-translator'
import { RateLimiter } from './rate-limiter'
import {
  DEFAULT_RETRY_SETTINGS,
  TranslationCancelled,
  MAX_LANES,
  translateDocument,
  type TranslateDeps,
  type TranslateProgress
} from './translate-document'

const MODEL: ModelInfo = {
  id: 'a/b',
  name: 'A',
  contextLength: 100_000,
  maxCompletionTokens: 8000,
  isModerated: false,
  pricing: { prompt: 0, completion: 0 },
  structuredOutputs: true,
  responseFormat: true
}

const srt = (...lines: string[]): SubtitleDocument<unknown> =>
  srtFormat.parse(
    lines
      .map((t, i) => {
        const s = String(i + 1).padStart(2, '0')
        return `${i + 1}\n00:00:${s},000 --> 00:00:${s},500\n${t}\n`
      })
      .join('\n')
  )

/** Lines requested in <target> (translation) or <source> (repair). */
function targetLines(req: ChatRequest): Map<number, string> {
  const user = req.messages.find((m) => m.role === 'user')!.content
  const target = user.slice(user.indexOf('<target>'))
  const out = new Map<number, string>()
  for (const m of target.matchAll(/<line id="(\d+)">\n<source>(.*)<\/source>/g))
    out.set(Number(m[1]), m[2])
  if (out.size === 0)
    for (const m of target.matchAll(/<line id="(\d+)">(.*)<\/line>/g)) out.set(Number(m[1]), m[2])
  return out
}
const tr = (payload: string): string => `PT ${payload}`
const ok = (content: string, finishReason = 'stop'): ChatResult => ({
  content,
  finishReason,
  generationId: 'gen-x',
  usage: { promptTokens: 10, completionTokens: 5, cachedTokens: 2, cost: 0.001 }
})
const echo = (req: ChatRequest): ChatResult =>
  ok(JSON.stringify(Object.fromEntries([...targetLines(req)].map(([id, p]) => [id, tr(p)]))))

let t: Awaited<ReturnType<typeof openTestDatabase>>
let memory: JobMemoryService
beforeEach(async () => {
  t = await openTestDatabase()
  memory = new JobMemoryService(new JobMemoryRepository(t.db))
})
afterEach(() => t.close())

function deps(
  chat: (req: ChatRequest, call: number) => ChatResult | Promise<ChatResult>,
  over: Partial<TranslateDeps> = {}
): TranslateDeps & { calls: ChatRequest[]; sleep: ReturnType<typeof vi.fn> } {
  const calls: ChatRequest[] = []
  // Virtual clock: sleep advances time (the rate limiter relies on this to exit cooldown).
  let t = 1_000_000
  const sleep = vi.fn(async (ms: number) => {
    t += ms
  })
  return {
    calls,
    sleep,
    now: () => t,
    llm: {
      chat: async (req: ChatRequest) => {
        calls.push(req)
        return chat(req, calls.length)
      },
      generationCost: async () => ({ cost: 0.05, promptTokens: 1, completionTokens: 1 })
    },
    memory,
    models: { find: async (id: string) => (id === MODEL.id ? MODEL : null) },
    random: () => 1,
    ...over,
    ...(over.sleep ? {} : { sleep })
  } as TranslateDeps & { calls: ChatRequest[]; sleep: ReturnType<typeof vi.fn> }
}

const input = (
  doc: SubtitleDocument<unknown>,
  over: Record<string, unknown> = {}
): Parameters<typeof translateDocument<unknown>>[0] => ({
  doc,
  format: srtFormat,
  preset: { model: 'a/b', glossary: [], temperature: 0.3, prompt: '' },
  targetLang: 'pt-BR',
  ...over
})

describe('translateDocument', () => {
  it('translates, preserves tags, and writes to Job Memory; reprocessing skips the LLM', async () => {
    const doc = srt('Hello <i>world</i>, how are you?', 'Fine.')
    const d = deps(echo)
    const r = await translateDocument(input(doc), d)
    expect(r.status).toBe('completed')
    expect(srtFormat.serialize(r.doc as never)).toContain('PT Hello <i>world</i>, how are you?')
    expect(r.cache).toEqual({ hits: 0, misses: 2 })
    expect(r.usage).toMatchObject({
      requests: 1,
      promptTokens: 10,
      cost: 0.001,
      costIncomplete: false
    })

    const d2 = deps(echo)
    const r2 = await translateDocument(input(doc), d2)
    expect(d2.calls).toHaveLength(0)
    expect(r2.cache).toEqual({ hits: 2, misses: 0 })
    expect(srtFormat.serialize(r2.doc as never)).toBe(srtFormat.serialize(r.doc as never))
  })

  it("memory 'skip': sends all lines to the LLM, overwrites cache, and subsequent 'use' jobs read the new translations", async () => {
    const doc = srt('Hello <i>world</i>, how are you?', 'Fine.')
    await translateDocument(input(doc), deps(echo))

    const fixed = (req: ChatRequest): ChatResult =>
      ok(
        JSON.stringify(Object.fromEntries([...targetLines(req)].map(([id, p]) => [id, `NEW ${p}`])))
      )
    const skip = deps(fixed)
    const r = await translateDocument(input(doc, { memory: 'skip' }), skip)
    expect(skip.calls).toHaveLength(1)
    expect(targetLines(skip.calls[0]).size).toBe(2)
    expect(r.cache).toEqual({ hits: 0, misses: 2, skipped: true })
    expect(srtFormat.serialize(r.doc as never)).toContain('NEW Hello <i>world</i>, how are you?')

    const use = deps(echo)
    const r2 = await translateDocument(input(doc, { memory: 'use' }), use)
    expect(use.calls).toHaveLength(0)
    expect(r2.cache).toEqual({ hits: 2, misses: 0 })
    const out = srtFormat.serialize(r2.doc as never)
    expect(out).toContain('NEW Hello <i>world</i>, how are you?')
    expect(out).toContain('NEW Fine.')
    expect(out).not.toContain('PT ')
  })

  it("memory 'skip' keeps copies grouped: one request per context hash", async () => {
    const doc = srt(
      'The first episode title card',
      'The first episode title card',
      'The first episode title card'
    )
    const d = deps(echo)
    const r = await translateDocument(input(doc, { memory: 'skip' }), d)
    expect(d.calls).toHaveLength(1)
    expect(targetLines(d.calls[0]).size).toBe(1)
    expect(r.copies).toBe(2)
  })

  it('requests strict json_schema with require_parameters; falls back to json_object or none when unsupported', async () => {
    const doc = srt('Hello there my friend.')
    const d = deps(echo)
    await translateDocument(input(doc), d)
    expect(d.calls[0].responseFormat).toMatchObject({ type: 'json_schema' })
    expect(d.calls[0].requireParameters).toBe(true)

    for (const [m, expected] of [
      [{ ...MODEL, structuredOutputs: false }, { type: 'json_object' }],
      [{ ...MODEL, structuredOutputs: false, responseFormat: false }, undefined]
    ] as const) {
      const t2 = await openTestDatabase()
      const d2 = deps(echo, {
        memory: new JobMemoryService(new JobMemoryRepository(t2.db)),
        models: { find: async () => m }
      })
      await translateDocument(input(doc), d2)
      expect(d2.calls[0].responseFormat).toEqual(expected)
      t2.close()
    }
  })

  it('unknown model: throws LLM_UNKNOWN_MODEL without calling the LLM', async () => {
    const d = deps(echo)
    await expect(
      translateDocument(
        input(srt('Hello there.'), {
          preset: { model: 'x/y', glossary: [], temperature: 0.3, prompt: '' }
        }),
        d
      )
    ).rejects.toMatchObject({ code: 'LLM_UNKNOWN_MODEL' })
    expect(d.calls).toHaveLength(0)
  })

  it('accepts valid lines and repairs only invalid ones with problems listed in the prompt', async () => {
    const doc = srt('One <i>two</i> three four.', 'Five six seven eight.')
    const d = deps((req, call) => {
      if (call === 1) return ok(JSON.stringify({ '1': 'PT one two three four.', '2': 'PT five' }))
      return echo(req)
    })
    const r = await translateDocument(input(doc), d)
    expect(d.calls).toHaveLength(2)
    const repair = d.calls[1].messages[1].content
    expect(repair).toContain('<g1>…</g1> is missing')
    expect([...targetLines(d.calls[1]).keys()]).toEqual([1])
    expect(r.status).toBe('completed')
    expect(srtFormat.serialize(r.doc as never)).toContain('PT five')
  })

  it('exhausted after 3 attempts: keeps original line and marks it UNTRANSLATED_VALIDATION_FAILED', async () => {
    const lines = Array.from({ length: 12 }, (_, i) => `Line number ${i} is <i>here</i>.`)
    const doc = srt(...lines)
    const d = deps((req) => {
      const out = Object.fromEntries(
        [...targetLines(req)].map(([id, p]) => [id, id === 3 ? 'broken' : tr(p)])
      )
      return ok(JSON.stringify(out))
    })
    const r = await translateDocument(input(doc), d)
    expect(d.calls).toHaveLength(3)
    expect(r.status).toBe('completed-with-warnings')
    expect(r.failed).toEqual([
      expect.objectContaining({ cueId: 3, reason: 'UNTRANSLATED_VALIDATION_FAILED' })
    ])
    expect(srtFormat.serialize(r.doc as never)).toContain('Line number 2 is <i>here</i>.')
    const cov = analyzeCoverage(r.doc, { failures: r.failed })
    expect(cov.byReason).toEqual({ UNTRANSLATED_VALIDATION_FAILED: 1 })
  })

  it('unparseable JSON retries the entire chunk with the translation prompt', async () => {
    const d = deps((req, call) => (call === 1 ? ok('desculpe, não sei') : echo(req)))
    const r = await translateDocument(input(srt('Hello there friend.', 'Bye now friend.')), d)
    expect(d.calls).toHaveLength(2)
    expect(d.calls[1].messages[1].content).not.toContain('<problems>')
    expect(r.status).toBe('completed')
  })

  it('finish_reason length splits the chunk in half', async () => {
    const d = deps((req, call) => (call === 1 ? ok('{"1":"PT', 'length') : echo(req)))
    const r = await translateDocument(
      input(srt('Aa bb cc dd.', 'Ee ff gg hh.', 'Ii jj kk ll.', 'Mm nn oo pp.')),
      d
    )
    expect(d.calls.map((c) => [...targetLines(c).keys()])).toEqual([
      [1, 2, 3, 4],
      [1, 2],
      [3, 4]
    ])
    expect(r.status).toBe('completed')
  })

  it('length with long valid response up to truncation: accepts complete lines and retries only the cut line', async () => {
    const long = (req: ChatRequest): ChatResult => ({
      ...echo(req),
      content: echo(req).content.slice(0, -10),
      finishReason: 'length',
      usage: {
        promptTokens: 10,
        completionTokens: 300,
        cachedTokens: 0,
        cost: 0,
        reasoningTokens: 0
      }
    })
    const d = deps((req, call) => (call === 1 ? long(req) : echo(req)))
    const r = await translateDocument(input(longSrt(8)), d)
    // First 7 closed before truncation; only the 8th is retried (alone, without splitting again).
    expect(d.calls.map((c) => [...targetLines(c).keys()])).toEqual([[1, 2, 3, 4, 5, 6, 7, 8], [8]])
    expect(r.status).toBe('completed')
  })

  it('repeated length: splits at most MAX_LENGTH_SPLITS levels before spending attempts', async () => {
    const d = deps(() => ok('{"1":"PT', 'length'))
    const err = await translateDocument(input(longSrt(40)), d).catch((e) => e)
    expect(err).toMatchObject({ code: 'LLM_TOO_MANY_FAILURES' })
    // 40 -> 20 -> 10 -> 5 (3 levels = 1 + 2 + 4 requests), then 8 leaves × 3 attempts.
    expect(d.calls).toHaveLength(1 + 2 + 4 + 8 * MAX_CONTENT_ATTEMPTS)
    expect(Math.min(...d.calls.map((c) => targetLines(c).size))).toBe(5)
  })

  it('length split inherits attempts already spent by lines', async () => {
    const d = deps((req, call) => {
      if (call === 2) return ok('{"1":"PT', 'length')
      if (targetLines(req).has(1)) return ok('desculpe, não sei')
      return echo(req)
    })
    await translateDocument(
      input(srt('Aa bb cc dd.', 'Ee ff gg hh.', 'Ii jj kk ll.', 'Mm nn oo pp.')),
      d
    ).catch(() => undefined)
    // Round 1 spent 1 attempt; the [1, 2] half only has 2 left (splitting does not reset attempts).
    expect(d.calls.map((c) => [...targetLines(c).keys()])).toEqual([
      [1, 2, 3, 4],
      [1, 2, 3, 4],
      [1, 2],
      [1, 2],
      [3, 4]
    ])
  })

  it('moderation: splits until isolated; blocked line becomes CONTENT_FILTERED and does not count toward failure limit', async () => {
    const d = deps((req) => {
      if (targetLines(req).has(3)) throw new LlmError('moderation', 'blocked')
      return echo(req)
    })
    const r = await translateDocument(
      input(srt('Aa bb cc dd.', 'Ee ff gg hh.', 'Ii jj kk ll.', 'Mm nn oo pp.')),
      d
    )
    expect(r.failed).toEqual([
      expect.objectContaining({ cueId: 3, reason: 'UNTRANSLATED_CONTENT_FILTERED' })
    ])
    expect(r.status).toBe('completed-with-warnings')
    expect(srtFormat.serialize(r.doc as never)).toContain('PT Mm nn oo pp.')
  })

  it('429 honors Retry-After and then continues', async () => {
    const d = deps((req, call) => {
      if (call === 1) throw new LlmError('rate-limit', 'slow down', { retryAfterMs: 3000 })
      return echo(req)
    })
    const r = await translateDocument(input(srt('Hello there friend.')), d)
    expect(d.sleep).toHaveBeenCalledWith(3000, expect.any(AbortSignal))
    expect(r.usage.requests).toBe(1)
  })

  it('401 fails the job with LLM_AUTH', async () => {
    const d = deps(() => {
      throw new LlmError('auth', 'bad key', { status: 401 })
    })
    await expect(translateDocument(input(srt('Hello there friend.')), d)).rejects.toMatchObject({
      code: 'LLM_AUTH'
    })
  })

  it('exhausted transient errors trigger 2 extra chunk rounds (60 s, 120 s), then LLM_UNAVAILABLE', async () => {
    const d = deps(() => {
      throw new LlmError('stream-error', 'died', { generationId: 'gen-1' })
    })
    const err = await translateDocument(input(srt('Hello there friend.')), d).catch((e) => e)
    expect(err).toMatchObject({ code: 'LLM_UNAVAILABLE' })
    expect(d.calls).toHaveLength(9) // 3 attempts × (1 + 2 extra rounds)
    expect(d.sleep).toHaveBeenCalledWith(60_000, expect.any(AbortSignal))
    expect(d.sleep).toHaveBeenCalledWith(120_000, expect.any(AbortSignal))
  })

  describe('404 "No endpoints found": downgrades output mode', () => {
    const noEndpoint = (): LlmError =>
      new LlmError(
        'unsupported-params',
        'No endpoints found that can handle the requested parameters.',
        { status: 404 }
      )
    /** Output mode step of each request, in dispatch order. */
    const modeOf = (c: ChatRequest): string =>
      c.requireParameters ? 'json_schema_strict' : (c.responseFormat?.type ?? 'prompt')

    it('404 on strict json_schema: chunk completes on the next step without backoff or extra round', async () => {
      const d = deps((req) => {
        if (req.requireParameters) throw noEndpoint()
        return echo(req)
      })
      const r = await translateDocument(input(srt('Hello there friend.')), d)
      expect(r.status).toBe('completed')
      expect(r.failed).toEqual([])
      expect(d.calls.map(modeOf)).toEqual(['json_schema_strict', 'json_schema'])
      // Step 2: same schema, without require_parameters.
      expect(d.calls[1].responseFormat).toMatchObject({ type: 'json_schema' })
      expect(d.calls[1].requireParameters).toBeUndefined()
      expect(d.sleep).not.toHaveBeenCalled()
      expect(r.notices).toEqual([
        { code: 'output-mode', model: MODEL.id, from: 'json_schema_strict', to: 'json_schema' }
      ])
    })

    it('full ladder: strict → json_schema → json_object → prompt only', async () => {
      const d = deps((req) => {
        if (req.responseFormat) throw noEndpoint()
        return echo(req)
      })
      const r = await translateDocument(input(srt('Hello there friend.')), d)
      expect(r.failed).toEqual([])
      expect(d.calls.map(modeOf)).toEqual([
        'json_schema_strict',
        'json_schema',
        'json_object',
        'prompt'
      ])
      expect(d.calls[3].responseFormat).toBeUndefined()
      expect(d.sleep).not.toHaveBeenCalled()
      expect(r.notices).toHaveLength(3)
    })

    it('404 on every step: throws LLM_NO_ENDPOINT with account restrictions and no retries', async () => {
      const d = deps(() => {
        throw noEndpoint()
      })
      const err = await translateDocument(input(srt('Hello there friend.')), d).catch((e) => e)
      expect(err).toMatchObject({ code: 'LLM_NO_ENDPOINT' })
      expect(err.message).toContain('provider restrictions')
      expect(err.message).toContain('https://openrouter.ai/settings/privacy')
      expect(d.calls).toHaveLength(4)
      expect(d.sleep).not.toHaveBeenCalled()
    })

    it('model without structured_outputs starts at json_object and downgrades to prompt only', async () => {
      const d = deps(
        (req) => {
          if (req.responseFormat) throw noEndpoint()
          return echo(req)
        },
        { models: { find: async () => ({ ...MODEL, structuredOutputs: false }) } }
      )
      await translateDocument(input(srt('Hello there friend.')), d)
      expect(d.calls.map(modeOf)).toEqual(['json_object', 'prompt'])
    })

    it('downgraded mode applies to the whole job: subsequent chunks and other lanes stay downgraded', async () => {
      const d = deps(
        async (req) => {
          await new Promise((r) => setTimeout(r, 1))
          if (req.requireParameters) throw noEndpoint()
          return echo(req)
        },
        { lanes: async () => 4 }
      )
      const r = await translateDocument(input(longSrt(400)), d)
      expect(r.failed).toEqual([])
      const modes = d.calls.map(modeOf)
      const firstDowngraded = modes.indexOf('json_schema')
      // Only the in-flight lane heads go out in strict mode; none after the downgrade.
      expect(modes.slice(0, firstDowngraded).every((m) => m === 'json_schema_strict')).toBe(true)
      expect(firstDowngraded).toBeLessThanOrEqual(4)
      expect(modes.slice(firstDowngraded).every((m) => m === 'json_schema')).toBe(true)
      expect(d.calls.length - firstDowngraded).toBeGreaterThan(4) // confirms chunks after lane heads
      // Four lanes hit 404, but the job only downgrades one step.
      expect(r.notices).toHaveLength(1)
    })
  })

  it('extra round resends only the missing lines', async () => {
    const lines = ['Hello there friend.', 'How are you doing today?', 'Fine, thanks a lot.']
    let failing = false
    const d = deps((req, call) => {
      if (call === 1) {
        // Only the 1st line comes back valid; repairing the rest hits a network error.
        const first = [...targetLines(req)][0]
        failing = true
        return ok(JSON.stringify({ [first[0]]: tr(first[1]) }))
      }
      if (failing && call <= 4) throw new LlmError('network', 'down')
      return echo(req)
    })
    const r = await translateDocument(input(srt(...lines)), d, {})
    expect(r.failed).toEqual([])
    const last = d.calls.at(-1)!
    expect([...targetLines(last).keys()]).toHaveLength(2)
  })

  it('chunkRounds = 0: fails without extra rounds', async () => {
    const d = deps(
      () => {
        throw new LlmError('network', 'down')
      },
      { retrySettings: async () => ({ ...DEFAULT_RETRY_SETTINGS, chunkRounds: 0 }) }
    )
    await expect(translateDocument(input(srt('Hello there friend.')), d)).rejects.toMatchObject({
      code: 'LLM_UNAVAILABLE'
    })
    expect(d.calls).toHaveLength(3)
  })

  it('free-model daily quota: throws LLM_DAILY_LIMIT immediately with reset time', async () => {
    const d = deps(() => {
      throw new LlmError('daily-limit', 'free-models-per-day', {
        status: 429,
        rateLimit: { limit: 50, remaining: 0, resetAtMs: Date.UTC(2026, 0, 2) }
      })
    })
    const err = await translateDocument(input(srt('Hello there friend.')), d).catch((e) => e)
    expect(err).toMatchObject({ code: 'LLM_DAILY_LIMIT' })
    expect(err.message).toContain('2026-01-02T00:00:00.000Z')
    expect(d.calls).toHaveLength(1)
  })

  it('429 puts the tier in cooldown on the shared limiter so another job also waits', async () => {
    let t = 0
    const sleep = vi.fn(async (ms: number) => {
      t += ms
    })
    const limiter = new RateLimiter({
      config: async () => ({ freeRpm: 100, paidRpm: null }),
      sleep,
      now: () => t
    })
    const a = deps(
      (req, call) => {
        if (call === 1) throw new LlmError('rate-limit', 'slow', { retryAfterMs: 5000 })
        return echo(req)
      },
      { limiter, sleep, now: () => t }
    )
    await translateDocument(input(srt('Hello there friend.')), a)
    expect(limiter.cooldownUntil('free')).toBeNull()
    expect(sleep).toHaveBeenCalledWith(5000, expect.any(AbortSignal))
    // Active cooldown => next job waits before its 1st request.
    limiter.cooldown('free', t + 7000)
    const b = deps(echo, { limiter, sleep, now: () => t })
    const events: TranslateProgress[] = []
    await translateDocument(input(srt('Other line here.')), b, {
      onProgress: (p) => events.push(p)
    })
    expect(sleep).toHaveBeenLastCalledWith(7000, expect.any(AbortSignal))
    expect(events).toContainEqual(
      expect.objectContaining({ waiting: { reason: 'cooldown', untilMs: 7000 + 5000 } })
    )
    expect(events.at(-1)!.waiting).toBeUndefined()
  })

  it('backoff appears in progress as waiting and clears when the request is sent', async () => {
    const d = deps((req, call) => {
      if (call === 1) throw new LlmError('server', 'oops', { status: 500 })
      return echo(req)
    })
    const events: TranslateProgress[] = []
    await translateDocument(input(srt('Hello there friend.')), d, {
      onProgress: (p) => events.push(p)
    })
    const w = events.findIndex((e) => e.waiting?.reason === 'backoff')
    expect(w).toBeGreaterThan(-1)
    expect(events[w + 1].waiting).toBeUndefined()
  })

  it('cancellation: throws TranslationCancelled with /generation cost and already committed rows', async () => {
    const ac = new AbortController()
    const lines = Array.from({ length: 50 }, (_, i) => `Sentence number ${i} goes here.`)
    const d = deps((req, call) => {
      if (call === 2) {
        ac.abort()
        throw new LlmError('aborted', 'aborted', { generationId: 'gen-2' })
      }
      return echo(req)
    })
    const err = await translateDocument(input(srt(...lines)), d, { signal: ac.signal }).catch(
      (e) => e
    )
    expect(err).toBeInstanceOf(TranslationCancelled)
    expect(err.code).toBe('CANCELLED')
    expect(err.usage).toMatchObject({ requests: 1, cost: 0.001 + 0.05, costIncomplete: false })
    expect((await memory.stats()).rows).toBe(40)
  })

  it('abort after response received: paid response is saved and no new requests are sent', async () => {
    const ac = new AbortController()
    const lines = Array.from({ length: 50 }, (_, i) => `Sentence number ${i} goes here.`)
    const d = deps((req) => {
      ac.abort()
      return echo(req)
    })
    const err = await translateDocument(input(srt(...lines)), d, { signal: ac.signal }).catch(
      (e) => e
    )
    expect(err).toBeInstanceOf(TranslationCancelled)
    expect(d.calls).toHaveLength(1)
    expect((await memory.stats()).rows).toBe(40)
  })

  it('over 10% exhausted: aborts early with LLM_TOO_MANY_FAILURES', async () => {
    const lines = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} goes here.`)
    const d = deps(() => ok('{}'))
    await expect(translateDocument(input(srt(...lines)), d)).rejects.toMatchObject({
      code: 'LLM_TOO_MANY_FAILURES'
    })
    expect(d.calls).toHaveLength(3) // first chunk already exceeds the failure ratio
  })

  it('copies (same context hash): sends only one to the LLM and applies the translation to all', async () => {
    const sign = 'The village <i>chief</i> is watching us.'
    const doc = srt(sign, sign, 'Fine, then.', sign, sign)
    const d = deps(echo)
    const r = await translateDocument(input(doc), d)
    expect(r.status).toBe('completed')
    expect(d.calls).toHaveLength(1)
    expect([...targetLines(d.calls[0]).values()]).toEqual([
      'The village <g1>chief</g1> is watching us.',
      'Fine, then.'
    ])
    const out = srtFormat.serialize(r.doc as never)
    expect(out.match(/PT The village <i>chief<\/i> is watching us\./g)).toHaveLength(4)
    expect(r.copies).toBe(3)
    expect(r.cache).toEqual({ hits: 0, misses: 5 })
    // Copies are omitted from <context> so they do not repeat the same line.
    expect(d.calls[0].messages[1].content.match(/watching us/g)).toHaveLength(1)
  })

  it('copies of a failed line count once toward the 10% failure limit', async () => {
    const bad = 'This sign line never validates at all.'
    const lines = [
      ...Array.from({ length: 30 }, () => bad),
      ...Array.from({ length: 30 }, (_, i) => `Sentence number ${i} goes here.`)
    ]
    const d = deps((req) => {
      const ids = [...targetLines(req)].filter(([, p]) => p !== bad)
      return ok(JSON.stringify(Object.fromEntries(ids.map(([id, p]) => [id, tr(p)]))))
    })
    const r = await translateDocument(input(srt(...lines)), d)
    expect(r.status).toBe('completed-with-warnings')
    expect(r.failed).toHaveLength(30)
    expect(new Set(r.failed.map((f) => f.cueId)).size).toBe(30)
  })

  it('sequential: 2nd chunk receives 1st chunk translations in context, including cache hits', async () => {
    const lines = Array.from({ length: 45 }, (_, i) => `Sentence number ${i} goes here.`)
    const d = deps(echo)
    await translateDocument(input(srt(...lines)), d)
    expect(d.calls).toHaveLength(2)
    const second = d.calls[1].messages[1].content
    expect(second).toContain('<translation>PT Sentence number 39 goes here.</translation>')
    expect(second.match(/<translation>/g)).toHaveLength(5)
  })

  it('progress: tracks completed/in-flight chunks and timeline map', async () => {
    const lines = Array.from({ length: 45 }, (_, i) => `Sentence number ${i} goes here.`)
    const events: TranslateProgress[] = []
    await translateDocument(input(srt(...lines)), deps(echo), { onProgress: (p) => events.push(p) })
    expect(events[0]).toMatchObject({ phase: 'lookup', done: 0, total: 45, cached: 0 })
    expect(events).toContainEqual(
      expect.objectContaining({
        phase: 'translating',
        done: 0,
        chunk: { completed: 0, count: 2, inFlight: 1 },
        timeline: expect.objectContaining({ active: [[0, 40]], lanes: [[0, 45]] })
      })
    )
    expect(events).toContainEqual(
      expect.objectContaining({ done: 40, chunk: { completed: 1, count: 2, inFlight: 0 } })
    )
    expect(events.at(-1)).toMatchObject({
      done: 45,
      chunk: { completed: 2, count: 2, inFlight: 0 },
      timeline: { total: 45, cached: [], translated: [[0, 45]], failed: [], active: [] }
    })
  })

  it('progress: cached lines already count as done and totals add up', async () => {
    await translateDocument(input(srt('Sentence one goes right here.')), deps(echo))
    const events: TranslateProgress[] = []
    await translateDocument(
      input(srt('Sentence one goes right here.', 'Sentence two goes right here.')),
      deps(echo),
      { onProgress: (p) => events.push(p) }
    )
    expect(events[0]).toMatchObject({ done: 1, total: 2, cached: 1 })
    expect(events.at(-1)).toMatchObject({ done: 2, total: 2, cached: 1 })
  })

  it('injects glossary and preset style into System Prompt; scales max_tokens within model cap', async () => {
    const d = deps(echo)
    await translateDocument(
      input(srt('Hello senpai, how are you?'), {
        preset: {
          model: 'a/b',
          glossary: [{ source: 'senpai', rule: 'keep it' }],
          temperature: 0.7,
          prompt: 'Media type: anime.'
        }
      }),
      d
    )
    expect(d.calls[0].messages[0].content).toContain('1. "senpai": keep it')
    expect(d.calls[0].messages[0].content).toContain('<style>\nMedia type: anime.\n</style>')
    expect(d.calls[0].temperature).toBe(0.7)
    expect(d.calls[0].maxTokens).toBeGreaterThanOrEqual(256)
    expect(d.calls[0].maxTokens).toBeLessThanOrEqual(8000)
  })
})

/** Long SRT with realistic timecodes: 1.5 s cues every 2 s; `gapAfter` inserts 30 s silences. */
function longSrt(
  n: number,
  gapAfter: readonly number[] = [],
  text = (i: number): string => `Sentence number ${i} goes here.`
): SubtitleDocument<unknown> {
  const tc = (ms: number): string => {
    const h = Math.floor(ms / 3_600_000)
    const m = Math.floor(ms / 60_000) % 60
    const s = Math.floor(ms / 1000) % 60
    const p = (x: number, w = 2): string => String(x).padStart(w, '0')
    return `${p(h)}:${p(m)}:${p(s)},${p(ms % 1000, 3)}`
  }
  let t = 0
  const blocks: string[] = []
  for (let i = 0; i < n; i++) {
    blocks.push(`${i + 1}\n${tc(t)} --> ${tc(t + 1500)}\n${text(i)}\n`)
    t += 2000 + (gapAfter.includes(i) ? 30_000 : 0)
  }
  return srtFormat.parse(blocks.join('\n'))
}

const firstId = (req: ChatRequest): number => [...targetLines(req).keys()][0]

describe('translateDocument with reasoning models', () => {
  const NEMOTRON: ModelInfo = {
    ...MODEL,
    id: 'nvidia/nemotron-3-super-120b-a12b',
    maxCompletionTokens: 16384,
    reasoning: {
      mandatory: false,
      supportedEfforts: ['medium', 'low', 'none'],
      defaultEnabled: true,
      supportsMaxTokens: true
    }
  }
  const MANDATORY: ModelInfo = {
    ...MODEL,
    id: 'x/mandatory',
    reasoning: {
      mandatory: true,
      supportedEfforts: ['high', 'medium', 'low'],
      supportsMaxTokens: false
    }
  }
  const withModel = (m: ModelInfo): Partial<TranslateDeps> => ({
    models: { find: async (id: string) => (id === m.id ? m : null) }
  })
  const preset = (m: ModelInfo): Record<string, unknown> => ({
    preset: { model: m.id, glossary: [], temperature: 0.3, prompt: '' }
  })
  /** Reasoning exhausted the budget: `length`, empty content, output = max_tokens in reasoning. */
  const starved = (req: ChatRequest, reasoning = true): ChatResult => ({
    content: '',
    finishReason: 'length',
    generationId: 'gen-x',
    usage: {
      promptTokens: 10,
      completionTokens: req.maxTokens,
      cachedTokens: 0,
      cost: 0,
      ...(reasoning ? { reasoningTokens: req.maxTokens } : {})
    }
  })

  it('request body: Nemotron receives effort none; plain model receives no extra fields', async () => {
    const d = deps(echo, withModel(NEMOTRON))
    await translateDocument(input(srt('Hello there.'), preset(NEMOTRON)), d)
    expect(d.calls[0].reasoning).toEqual({ effort: 'none' })

    const plain = deps(echo)
    await translateDocument(input(srt('Hello there.')), plain)
    expect(Object.keys(plain.calls[0]).sort()).toMatchInlineSnapshot(`
      [
        "maxTokens",
        "messages",
        "model",
        "requireParameters",
        "responseFormat",
        "routing",
        "sessionId",
        "temperature",
      ]
    `)
    // Cheapest provider first; without /endpoints data, no quantization restriction.
    expect(plain.calls[0].routing).toEqual({ sort: 'price' })
  })

  it('length + empty: retries full 40-line chunk with larger budget without splitting', async () => {
    const d = deps((req, call) => (call === 1 ? starved(req) : echo(req)), withModel(NEMOTRON))
    const r = await translateDocument(input(longSrt(40), preset(NEMOTRON)), d)
    expect(d.calls.map((c) => targetLines(c).size)).toEqual([40, 40])
    expect(d.calls[1].maxTokens).toBe(d.calls[0].maxTokens * 2)
    expect(r.status).toBe('completed')
    expect(r.failed).toHaveLength(0)
  })

  it('without reasoning_tokens in usage: empty-content fallback also expands budget', async () => {
    const d = deps(
      (req, call) => (call <= 2 ? starved(req, false) : echo(req)),
      withModel(NEMOTRON)
    )
    const r = await translateDocument(input(longSrt(40), preset(NEMOTRON)), d)
    expect(d.calls.map((c) => targetLines(c).size)).toEqual([40, 40, 40])
    expect(d.calls.map((c) => c.maxTokens / d.calls[0].maxTokens)).toEqual([1, 2, 4])
    expect(r.status).toBe('completed')
  })

  it('expanded budget persists for subsequent chunks in the lane', async () => {
    const base = deps(echo, withModel(NEMOTRON))
    await translateDocument(input(longSrt(80), preset(NEMOTRON)), base)
    await t.close()
    t = await openTestDatabase()
    memory = new JobMemoryService(new JobMemoryRepository(t.db))
    const d = deps((req, call) => (call === 1 ? starved(req) : echo(req)), {
      ...withModel(NEMOTRON),
      memory
    })
    await translateDocument(input(longSrt(80), preset(NEMOTRON)), d)
    expect(d.calls.map((c) => targetLines(c).size)).toEqual([40, 40, 40])
    expect(d.calls[2].maxTokens).toBe(base.calls[1].maxTokens * 2)
  })

  it('expanded up to 4x and still empty: throws LLM_REASONING_BUDGET (at most 2 extra requests)', async () => {
    const d = deps((req) => starved(req), withModel(NEMOTRON))
    await expect(translateDocument(input(longSrt(40), preset(NEMOTRON)), d)).rejects.toMatchObject({
      code: 'LLM_REASONING_BUDGET'
    })
    expect(d.calls).toHaveLength(3)
    expect(d.calls.every((c) => targetLines(c).size === 40)).toBe(true)
  })

  it('mandatory reasoning: uses lowest effort and adds max_tokens headroom capped by the model', async () => {
    const plain = deps(echo)
    await translateDocument(input(srt('Hello there.')), plain)
    const d = deps(echo, withModel(MANDATORY))
    await translateDocument(input(srt('Hello there!'), preset(MANDATORY)), d)
    expect(d.calls[0].reasoning).toEqual({ effort: 'low' })
    expect(d.calls[0].maxTokens).toBe(plain.calls[0].maxTokens + 1024)

    const capped = { ...MANDATORY, maxCompletionTokens: 600 }
    const c = deps(echo, withModel(capped))
    await translateDocument(input(srt('Hello again!'), preset(capped)), c)
    expect(c.calls[0].maxTokens).toBe(600)
  })
})

describe('translateDocument with lanes', () => {
  it('perJob 4 with 10 chunks: 4 concurrent requests sharing the same session_id', async () => {
    let inFlight = 0
    let peak = 0
    const d = deps(
      async (req) => {
        inFlight++
        peak = Math.max(peak, inFlight)
        await new Promise((r) => setTimeout(r, 1))
        inFlight--
        return echo(req)
      },
      { lanes: async () => 4, sessionId: () => 'sess-1' }
    )
    const r = await translateDocument(input(longSrt(400)), d)
    expect(r.failed).toEqual([])
    expect(peak).toBe(4)
    expect(new Set(d.calls.map((c) => c.sessionId))).toEqual(new Set(['sess-1']))
  })

  it('laneShare: scales up to perJob × slots lanes (capped at MAX_LANES) with the same request count', async () => {
    const peakOf = async (lanes: number, laneShare?: number): Promise<[number, number]> => {
      let inFlight = 0
      let peak = 0
      const d = deps(
        async (req) => {
          inFlight++
          peak = Math.max(peak, inFlight)
          await new Promise((r) => setTimeout(r, 1))
          inFlight--
          return echo(req)
        },
        { lanes: async () => lanes }
      )
      await t.close()
      t = await openTestDatabase()
      memory = new JobMemoryService(new JobMemoryRepository(t.db))
      // 300 lines = 8 chunks: without extra slots, 4 lanes of 2 chunks.
      await translateDocument(input(longSrt(300)), { ...d, memory }, laneShare ? { laneShare } : {})
      return [peak, d.calls.length]
    }
    expect(await peakOf(4)).toEqual([4, 8])
    expect(await peakOf(4, 2)).toEqual([MAX_LANES, 8])
    expect(await peakOf(2, 3)).toEqual([6, 8])
    expect(await peakOf(4, 1)).toEqual([4, 8])
    // perJob 1 also scales: slots come from the job queue (jobs.concurrency) and would sit idle.
    expect(await peakOf(1, 4)).toEqual([4, 8])
    expect(await peakOf(1, 2)).toEqual([2, 8])
    expect(await peakOf(1, 1)).toEqual([1, 8])
  })

  it('laneShare: extra lanes share the same rate limiter (in-flight request cap)', async () => {
    let inFlight = 0
    let peak = 0
    const limiter = new RateLimiter({
      config: async () => ({ freeRpm: 1000, paidRpm: null, freeMaxInFlight: 3 }),
      sleep: async () => undefined
    })
    const d = deps(
      async (req) => {
        inFlight++
        peak = Math.max(peak, inFlight)
        await new Promise((r) => setTimeout(r, 2))
        inFlight--
        return echo(req)
      },
      { lanes: async () => 4, limiter }
    )
    const r = await translateDocument(input(longSrt(300)), d, { laneShare: 2 })
    expect(r.failed).toEqual([])
    expect(peak).toBe(3)
  })

  it('only the head of each lane is sent without <translation> in context', async () => {
    const d = deps(echo, { lanes: async () => 4 })
    await translateDocument(input(longSrt(400)), d)
    const withoutTranslation = d.calls.filter(
      (c) => !c.messages.find((m) => m.role === 'user')!.content.includes('<translation>')
    )
    expect(withoutTranslation).toHaveLength(4)
  })

  it('splits on silence gaps: next lane starts right after the gap', async () => {
    const d = deps(echo, { lanes: async () => 2 })
    // 150 lines = 4 chunks -> 2 lanes. Free cuts: 70..80, ideal 75; silence after index 77 -> lane 2 starts at id 79.
    await translateDocument(input(longSrt(150, [77])), d)
    const heads = d.calls
      .filter((c) => !c.messages.find((m) => m.role === 'user')!.content.includes('<translation>'))
      .map(firstId)
    expect(heads.sort((x, y) => x - y)).toEqual([1, 79])
  })

  it('does not inflate cost: parallel mode sends at most the same prompt volume as sequential', async () => {
    const size = (calls: ChatRequest[]): number =>
      calls.reduce((n, c) => n + c.messages.reduce((m, x) => m + x.content.length, 0), 0)
    const seq = deps(echo)
    await translateDocument(input(longSrt(400)), seq)
    await t.close()
    t = await openTestDatabase()
    memory = new JobMemoryService(new JobMemoryRepository(t.db))
    const par = deps(echo, { lanes: async () => 4 })
    await translateDocument(input(longSrt(400)), { ...par, memory })
    expect(par.calls.length).toBe(seq.calls.length)
    expect(size(par.calls)).toBeLessThanOrEqual(size(seq.calls))
  })

  it('fatal error in one lane drains: in-flight response from the other is saved and no new requests start', async () => {
    let releaseLane2!: () => void
    const lane2 = new Promise<void>((r) => (releaseLane2 = r))
    const d = deps(
      async (req) => {
        if (firstId(req) === 1) {
          // Wait until lane 2 is in flight before failing.
          await new Promise((r) => setTimeout(r, 5))
          setTimeout(releaseLane2, 5)
          throw new LlmError('auth', 'bad key', { status: 401 })
        }
        await lane2
        return echo(req)
      },
      { lanes: async () => 2 }
    )
    const err = await translateDocument(input(longSrt(160)), d).catch((e) => e)
    expect(err).toMatchObject({ code: 'LLM_AUTH' })
    expect(d.calls).toHaveLength(2)

    // Lane 2's response was paid for and validated: it must be saved in Job Memory.
    const again = deps(echo)
    await translateDocument(input(longSrt(160)), again)
    const sent = again.calls.reduce((n, c) => n + targetLines(c).size, 0)
    expect(sent).toBe(160 - 40)
  })

  it('cancellation aborts all lanes immediately', async () => {
    const ac = new AbortController()
    const signals: AbortSignal[] = []
    const d = deps(() => ok('{}'), {
      lanes: async () => 2,
      llm: {
        chat: (_req, signal) => {
          signals.push(signal!)
          if (signals.length === 2) setTimeout(() => ac.abort(), 1)
          return new Promise((_, reject) =>
            signal!.addEventListener('abort', () => reject(new LlmError('aborted', 'aborted')))
          )
        },
        generationCost: async () => null
      }
    })
    const err = await translateDocument(input(longSrt(160)), d, { signal: ac.signal }).catch(
      (e) => e
    )
    expect(err).toBeInstanceOf(TranslationCancelled)
    expect(signals).toHaveLength(2)
    expect(signals.every((s) => s.aborted)).toBe(true)
  })

  it('timeline: one range per lane and cached lines appear as already resolved', async () => {
    await translateDocument(input(longSrt(160)), deps(echo))
    // Modify the first 80 lines so the last 80 hit the cache.
    const changed = longSrt(160, [], (i) =>
      i < 80 ? `Changed sentence ${i} here.` : `Sentence number ${i} goes here.`
    )
    const events: TranslateProgress[] = []
    await translateDocument(input(changed), deps(echo, { lanes: async () => 4 }), {
      onProgress: (p) => events.push(p)
    })
    const last = events.at(-1)!
    expect(last.timeline!.cached).toEqual([[80, 160]])
    expect(last.timeline!.translated).toEqual([[0, 80]])
    expect(last.timeline!.lanes).toHaveLength(1)
  })
})

describe('translateDocument: invalid response diagnostics', () => {
  const recorder = (): { log: LlmLog; lines: { level: string; msg: string }[] } => {
    const lines: { level: string; msg: string }[] = []
    const at =
      (level: string) =>
      (msg: string): void => {
        lines.push({ level, msg })
      }
    return { lines, log: { info: at('info'), warn: at('warn'), debug: at('debug') } }
  }
  const warns = (lines: { level: string; msg: string }[], prefix: string): string[] =>
    lines.filter((l) => l.level === 'warn' && l.msg.startsWith(prefix)).map((l) => l.msg)

  it('empty response: warns with model, mode, finish, tokens, size, and reasoning; content only at debug', async () => {
    const { log, lines } = recorder()
    const d = deps(
      (req, call) =>
        call === 1
          ? {
              content: '',
              finishReason: 'stop',
              generationId: 'g',
              usage: { promptTokens: 10, completionTokens: 37, cachedTokens: 8, cost: 0 },
              reasoningChars: 120,
              provider: 'DeepInfra'
            }
          : echo(req),
      { log }
    )
    await translateDocument(input(srt('Hello there friend.')), d)
    expect(warns(lines, 'unparseable response')).toEqual([
      'unparseable response (empty content) model=a/b provider=DeepInfra mode=json_schema_strict ' +
        'finish=stop out=37 reasoning_tokens=? cached=8 reasoning_streamed=120ch chars=0'
    ])
  })

  it('invalid lines: warns with per-line reason without leaking subtitle text', async () => {
    const { log, lines } = recorder()
    const d = deps(
      (req, call) =>
        call === 1 ? ok('{"1":"PT secreto sem tags","2":"PT Bye now friend."}') : echo(req),
      { log }
    )
    await translateDocument(input(srt('Hello <i>world</i>, my friend.', 'Bye now friend.')), d)
    const [w] = warns(lines, 'invalid lines in response')
    expect(w).toMatch(/^invalid lines in response: 1\/2 \[1:MISSING_MARKER[^\]]*\] model=a\/b /)
    expect(w).toContain('finish=stop out=5')
    expect(
      lines
        .filter((l) => l.level !== 'debug')
        .map((l) => l.msg)
        .join('\n')
    ).not.toContain('secreto')
    expect(lines.some((l) => l.level === 'debug' && l.msg.includes('secreto'))).toBe(true)
  })

  it('single-line truncated JSON with complete value (Nemotron case) is accepted without repair', async () => {
    const { log, lines } = recorder()
    const d = deps(() => ok('{"1":"PT Hello there friend."', 'length'), { log })
    const r = await translateDocument(input(srt('Hello there friend.')), d)
    expect(d.calls).toHaveLength(1)
    expect(r.status).toBe('completed')
    expect(warns(lines, 'truncated response')).toEqual([
      expect.stringMatching(/^truncated response: recovered 1\/1 lines model=a\/b .*finish=length/)
    ])
  })

  it('truncated JSON with no complete pair ({"96": "E): logs reason and retries the line', async () => {
    const { log, lines } = recorder()
    const d = deps((req, call) => (call === 1 ? ok('{"1": "E', 'length') : echo(req)), { log })
    const r = await translateDocument(input(srt('Hello there friend.')), d)
    expect(d.calls).toHaveLength(2)
    expect(r.status).toBe('completed')
    expect(warns(lines, 'unparseable response')).toEqual([
      expect.stringContaining('(malformed or truncated JSON with no complete entry) model=a/b')
    ])
  })

  it('logs HTTP error body only on the first failure of the lane', async () => {
    const { log, lines } = recorder()
    const d = deps(
      (req, call) => {
        if (call <= 2)
          throw new LlmError('server', 'boom', { status: 500, body: '{"error":{"code":500}}' })
        return echo(req)
      },
      { log }
    )
    await translateDocument(input(srt('Hello there friend.')), d)
    expect(warns(lines, 'chat failed body')).toEqual([
      'chat failed body model=a/b mode=json_schema_strict status=500: {"error":{"code":500}}'
    ])
  })
})

describe('translateDocument: content guard (shift, duplication, echo)', () => {
  const S1 = 'Where did you put the keys yesterday?'
  const S2 = 'I parked the car behind the station.'
  const S3 = 'We should go before it gets dark.'
  const ECHO = 'I told you a hundred times not to touch my things.'

  /** Translations committed to Job Memory, grouped by cue ID. */
  const committed = (): Map<number, string[]> => {
    const out = new Map<number, string[]>()
    const original = memory.commitChunk.bind(memory)
    vi.spyOn(memory, 'commitChunk').mockImplementation(async (ctx, entries) => {
      for (const e of entries)
        out.set(e.hashed.cueId, [...(out.get(e.hashed.cueId) ?? []), e.translated])
      return original(ctx, entries)
    })
    return out
  }
  const warnLog = (): { log: LlmLog; warns: string[] } => {
    const warns: string[] = []
    const noop = (): void => {}
    return { warns, log: { info: noop, debug: noop, warn: (m: string) => warns.push(m) } }
  }

  it('shift with duplicated line: commits nothing from the round and repairs the whole chunk', async () => {
    const memo = committed()
    const d = deps((req, call) =>
      call === 1 ? ok(JSON.stringify({ '1': tr(S2), '2': tr(S3), '3': tr(S3) })) : echo(req)
    )
    const r = await translateDocument(input(srt(S1, S2, S3)), d)
    expect(d.calls).toHaveLength(2)
    expect([...targetLines(d.calls[1]).keys()]).toEqual([1, 2, 3])
    const repair = d.calls[1].messages[1].content
    expect(repair).toContain('has the same translation as line 3')
    expect(repair).toContain('the ids may be shifted')
    // Only the valid translations from the second round were committed.
    expect(memo).toEqual(
      new Map([
        [1, [tr(S1)]],
        [2, [tr(S2)]],
        [3, [tr(S3)]]
      ])
    )
    expect(r.status).toBe('completed')
    expect(srtFormat.serialize(r.doc as never)).toContain(tr(S1))
  })

  it('verbatim echo on a long line (en → pt-BR) requests repair for that line only', async () => {
    const d = deps((req, call) =>
      call === 1 ? ok(JSON.stringify({ '1': tr(S1), '2': ECHO })) : echo(req)
    )
    const r = await translateDocument(input(srt(S1, ECHO), { sourceLang: 'eng' }), d)
    expect(d.calls).toHaveLength(2)
    expect([...targetLines(d.calls[1]).keys()]).toEqual([2])
    expect(d.calls[1].messages[1].content).toContain('was returned untranslated')
    expect(r.status).toBe('completed')
  })

  it('persistent echo on the last attempt: accepted with warning without failing the line or job', async () => {
    const memo = committed()
    const { log, warns } = warnLog()
    const d = deps(
      (req) =>
        ok(
          JSON.stringify(
            Object.fromEntries(
              [...targetLines(req)].map(([id, p]) => [id, id === 1 ? ECHO : tr(p)])
            )
          )
        ),
      { log }
    )
    const r = await translateDocument(input(srt(ECHO, S1), { sourceLang: 'en' }), d)
    expect(d.calls).toHaveLength(3)
    expect(r.status).toBe('completed')
    expect(r.failed).toEqual([])
    expect(memo.get(1)).toEqual([ECHO])
    expect(
      warns.filter((w) => w.startsWith('content guard: accepted on the last attempt'))
    ).toEqual([expect.stringContaining('[1:UNTRANSLATED_ECHO]')])
  })

  it('without source language, echo is not checked (subtitles may already be in target language)', async () => {
    const d = deps((req) =>
      ok(JSON.stringify(Object.fromEntries([...targetLines(req)].map(([id]) => [id, ECHO]))))
    )
    const r = await translateDocument(input(srt(ECHO)), d)
    expect(d.calls).toHaveLength(1)
    expect(r.status).toBe('completed')
  })

  it('truncated response: duplicated lines before the cut are rejected and sent to split', async () => {
    const memo = committed()
    const d = deps((req, call) =>
      call === 1
        ? ok(`{"1":${JSON.stringify(tr(S2))},"2":${JSON.stringify(tr(S2))},"3":"PT We sh`, 'length')
        : echo(req)
    )
    const r = await translateDocument(input(srt(S1, S2, S3)), d)
    expect(d.calls.map((c) => [...targetLines(c).keys()])).toEqual([[1, 2, 3], [1, 2], [3]])
    expect(memo.get(1)).toEqual([tr(S1)])
    expect(r.status).toBe('completed')
  })
})
