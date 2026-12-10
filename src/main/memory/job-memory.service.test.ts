import { createClient, type Client } from '@libsql/client'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { initDatabase } from '../database/init'
import { JobMemoryRepository } from '../database/repositories/job-memory.repository'
import { AppError } from '../errors'
import { assFormat } from '../parsers/ass'
import { srtFormat } from '../parsers/srt'
import { computeContextHashes } from './context-hash'
import { PROMPT_RULES_VERSION } from '../llm/prompt-builder'
import { JobMemoryService, type MemoryContext } from './job-memory.service'
import { promptHash } from './memory-key'

const DAY = 86_400_000
let dir: string
let client: Client
let now: number
let busy: boolean
let repo: JobMemoryRepository
let svc: JobMemoryService

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'bakasub-svc-'))
  client = createClient({ url: `file:${join(dir, 't.db')}` })
  const db = await initDatabase(client, resolve('drizzle'))
  now = 100 * DAY
  busy = false
  repo = new JobMemoryRepository(db, () => now)
  svc = new JobMemoryService(repo, { now: () => now, isBusy: () => busy })
})
afterEach(() => {
  client.close()
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch {
    /* Windows: libsql may keep the file handle open; best-effort cleanup */
  }
})

const doc = srtFormat.parse(
  '1\n00:00:01,000 --> 00:00:02,000\nOlá <i>mundo</i> lindo hoje\n\n2\n00:00:03,000 --> 00:00:04,000\nTudo bem com você?\n'
)
const ctx = (over: Partial<Parameters<typeof JobMemoryService.context>[0]> = {}): MemoryContext =>
  JobMemoryService.context({
    targetLang: 'pt-br',
    model: 'm/a',
    glossary: [],
    lexInline: srtFormat.lexInline,
    ...over
  })

describe('JobMemoryService', () => {
  it('context canonicalizes language and glossary', () => {
    expect(ctx().key).toEqual({
      targetLang: 'pt-BR',
      model: 'm/a',
      promptHash: promptHash([]),
      mediaScope: ''
    })
  })

  it('entries saved under older prompt rules version become misses without migration', async () => {
    const current = ctx()
    const old: MemoryContext = {
      ...current,
      key: { ...current.key, promptHash: promptHash([], '', PROMPT_RULES_VERSION - 1) }
    }
    const first = await svc.lookupDocument(doc, old)
    await svc.commitChunk(old, [
      { hashed: first.misses[0], translated: 'Hello <g1>world</g1> beautiful today' },
      { hashed: first.misses[1], translated: 'All good with you?' }
    ])
    expect((await svc.lookupDocument(doc, old, { peek: true })).hits.size).toBe(2)
    const fresh = await svc.lookupDocument(doc, current, { peek: true })
    expect(fresh.hits.size).toBe(0)
    expect(fresh.misses.map((m) => m.cueId)).toEqual([1, 2])
  })

  it('full miss, commit, and hit on reprocessing', async () => {
    const c = ctx()
    const first = await svc.lookupDocument(doc, c)
    expect(first.hits.size).toBe(0)
    expect(first.misses.map((m) => m.cueId)).toEqual([1, 2])

    const r = await svc.commitChunk(c, [
      { hashed: first.misses[0], translated: 'Hello <g1>world</g1> beautiful today' },
      { hashed: first.misses[1], translated: 'All good with you?' }
    ])
    expect(r).toEqual({ written: 2, rejected: [] })

    const second = await svc.lookupDocument(doc, c)
    expect(second.misses).toEqual([])
    expect(second.hits.get(1)?.translated).toBe('Hello <g1>world</g1> beautiful today')
  })

  it('misses with the same context hash produce one representative and grouped copies', async () => {
    const sign = 'The village chief is watching us.'
    const d = srtFormat.parse(
      [sign, 'Fine, then.', sign, sign]
        .map((t, i) => `${i + 1}\n00:00:0${i},000 --> 00:00:0${i},500\n${t}\n`)
        .join('\n')
    )
    const r = await svc.lookupDocument(d, ctx())
    const ids = (us: readonly { cueId: number }[]): number[] => us.map((u) => u.cueId)
    expect(r.misses).toHaveLength(2)
    const [rep] = r.misses
    expect(rep.unit.payload).toBe(sign)
    expect(ids(r.copies.get(rep.cueId)!)).toHaveLength(2)
    expect(r.copies.size).toBe(1)
  })

  it('same line with different actors yields distinct units; same actor groups as copies', async () => {
    const line = "I'm so tired of this, seriously."
    const ev = (name: string, s: number): string =>
      `Dialogue: 0,0:00:0${s}.00,0:00:0${s}.50,Default,${name},0,0,0,,${line}`
    const d = assFormat.parse(
      `[Events]\n${[ev('Simon', 1), ev('Yoko', 2), ev('Simon', 3), ev('Default', 4)].join('\n')}\n`
    )
    const c = ctx({ lexInline: assFormat.lexInline })
    const r = await svc.lookupDocument(d, c)
    expect(r.misses.map((m) => m.cueId)).toEqual([1, 2, 4])
    expect(r.copies.get(1)!.map((u) => u.cueId)).toEqual([3])
    expect(r.copies.size).toBe(1)

    await svc.commitChunk(c, [
      { hashed: r.misses[0], translated: 'Estou tão cansado disso, sério.' },
      { hashed: r.misses[1], translated: 'Estou tão cansada disso, sério.' }
    ])
    const again = await svc.lookupDocument(d, c, { peek: true })
    expect(again.hits.get(1)?.translated).toBe('Estou tão cansado disso, sério.')
    expect(again.hits.get(2)?.translated).toBe('Estou tão cansada disso, sério.')
    expect(again.hits.get(3)?.translated).toBe('Estou tão cansado disso, sério.')
    expect(again.misses.map((m) => m.cueId)).toEqual([4])
  })

  describe('lookup compares normalized sourceText', () => {
    const one = (text: string): ReturnType<typeof srtFormat.parse> =>
      srtFormat.parse(`1\n00:00:01,000 --> 00:00:02,000\n${text}\n`)
    const canonical = 'Café com leite está pronto agora'
    const variants: [string, string][] = [
      ['NBSP', 'Café com\u00A0leite está pronto agora'],
      ['NFD', canonical.normalize('NFD')],
      ['multiple spaces', 'Café  com   leite está pronto agora']
    ]

    it.each(variants)('stored %s hits the canonical form (and vice versa)', async (_, variant) => {
      const c = ctx()
      const stored = computeContextHashes(one(variant))[0]
      expect(stored.unit.payload).not.toBe(canonical)
      await svc.commitChunk(c, [{ hashed: stored, translated: 'Coffee with milk is ready now' }])
      const r = await svc.lookupDocument(one(canonical), c, { peek: true })
      expect(r.hits.get(1)?.translated).toBe('Coffee with milk is ready now')
      expect(r.misses).toHaveLength(0)
      const back = await svc.lookupDocument(one(variant), c, { peek: true })
      expect(back.hits.size).toBe(1)
    })

    it('hash collision with different normalized text remains a miss', async () => {
      const c = ctx()
      const real = computeContextHashes(one(canonical))[0]
      const forged = { ...real, unit: { ...real.unit, payload: 'Something else entirely here' } }
      await svc.commitChunk(c, [{ hashed: forged, translated: 'Algo totalmente diferente aqui' }])
      const r = await svc.lookupDocument(one(canonical), c, { peek: true })
      expect(r.hits.size).toBe(0)
      expect(r.misses).toHaveLength(1)
    })
  })

  it('concurrent writes (lanes, jobs) are queued without SQLITE_BUSY', async () => {
    // libsql transactions grab separate pool connections; without serialization, the second hits database locked.
    const c = ctx()
    const { misses } = await svc.lookupDocument(doc, c)
    const results = await Promise.all(
      Array.from({ length: 8 }, (_, i) =>
        svc.commitChunk(c, [{ hashed: misses[1], translated: `All good with you? ${i}` }])
      )
    )
    expect(results.every((r) => r.written === 1)).toBe(true)
    expect((await svc.lookupDocument(doc, c)).hits.get(2)?.translated).toBe('All good with you? 7')
  })

  it('hit updates last_used_at so entry survives prune', async () => {
    const c = ctx()
    const { misses } = await svc.lookupDocument(doc, c)
    await svc.commitChunk(c, [{ hashed: misses[1], translated: 'All good?' }])
    now += 10 * DAY
    await svc.lookupDocument(doc, c)
    now += DAY
    expect(await svc.prune(7)).toEqual({ deleted: 0 })
    now += 8 * DAY
    expect(await svc.prune(7)).toEqual({ deleted: 1 })
  })

  it('commit rejects translations that fail skeleton validation and writes the rest', async () => {
    const c = ctx()
    const { misses } = await svc.lookupDocument(doc, c)
    const r = await svc.commitChunk(c, [
      { hashed: misses[0], translated: 'Hello world' }, // missing <g1>
      { hashed: misses[1], translated: 'All good?' }
    ])
    expect(r.written).toBe(1)
    expect(r.rejected).toEqual([1])
  })

  it('corrupted hit that no longer validates counts as a miss', async () => {
    const c = ctx()
    const [h1] = computeContextHashes(doc)
    await repo.upsertMany(c.key, [
      { contextHash: h1.hash, sourceText: h1.unit.payload, translatedText: 'sem marcador' }
    ])
    const r = await svc.lookupDocument(doc, c)
    expect(r.hits.has(1)).toBe(false)
    expect(r.misses.map((m) => m.cueId)).toContain(1)
  })

  it('different model, language, glossary, or mediaScope do not share cache', async () => {
    const c = ctx()
    const { misses } = await svc.lookupDocument(doc, c)
    await svc.commitChunk(c, [{ hashed: misses[1], translated: 'All good?' }])
    for (const other of [
      ctx({ model: 'm/b' }),
      ctx({ targetLang: 'pt-PT' }),
      ctx({ glossary: [{ source: 'senpai', rule: 'manter' }] }),
      ctx({ mediaScope: 'tmdb:series:1' })
    ])
      expect((await svc.lookupDocument(doc, other)).hits.size).toBe(0)
  })

  it('same media shares cache; different media or unscoped cache does not', async () => {
    const a = ctx({ mediaScope: 'tmdb:series:1' })
    const first = await svc.lookupDocument(doc, a)
    await svc.commitChunk(a, [
      { hashed: first.misses[0], translated: 'Hello <g1>world</g1> beautiful today' },
      { hashed: first.misses[1], translated: 'All good with you?' }
    ])
    expect((await svc.lookupDocument(doc, ctx({ mediaScope: 'tmdb:series:1' }))).hits.size).toBe(2)
    expect((await svc.lookupDocument(doc, ctx({ mediaScope: 'tmdb:series:2' }))).hits.size).toBe(0)
    expect((await svc.lookupDocument(doc, ctx())).hits.size).toBe(0)
  })

  it('aborted signal writes nothing', async () => {
    const c = ctx()
    const { misses } = await svc.lookupDocument(doc, c)
    const ac = new AbortController()
    ac.abort()
    await expect(
      svc.commitChunk(c, [{ hashed: misses[1], translated: 'x' }], ac.signal)
    ).rejects.toMatchObject({ code: 'CANCELLED' })
    expect((await svc.stats()).rows).toBe(0)
  })

  it('dispose waits for in-flight write and rejects new ones', async () => {
    const c = ctx()
    const { misses } = await svc.lookupDocument(doc, c)
    const pending = svc.commitChunk(c, [{ hashed: misses[1], translated: 'All good?' }])
    await svc.dispose()
    await expect(pending).resolves.toMatchObject({ written: 1 })
    expect((await svc.stats()).rows).toBe(1)
    await expect(
      svc.commitChunk(c, [{ hashed: misses[1], translated: 'y' }])
    ).rejects.toMatchObject({ code: 'CANCELLED' })
  })

  it('blocks prune while a job is active', async () => {
    busy = true
    await expect(svc.prune('all')).rejects.toBeInstanceOf(AppError)
    await expect(svc.prune('all')).rejects.toMatchObject({ code: 'MEMORY_BUSY' })
  })
})

describe('lookupDocument with peek', () => {
  it('does not update last_used_at so cancelled preflight does not keep stale entries alive', async () => {
    const c = ctx()
    const { misses } = await svc.lookupDocument(doc, c)
    await svc.commitChunk(c, [{ hashed: misses[1], translated: 'All good?' }])
    now += 10 * DAY
    const r = await svc.lookupDocument(doc, c, { peek: true })
    expect(r.hits.size).toBe(1)
    expect(await svc.prune(7)).toEqual({ deleted: 1 })
  })
})
