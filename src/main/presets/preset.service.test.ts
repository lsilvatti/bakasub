import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { PresetRepository } from '../database/repositories/preset.repository'
import { openTestDatabase } from '../database/test-db'
import { BUILTIN_PRESETS } from './builtin-presets'
import { PresetService } from './preset.service'

let t: Awaited<ReturnType<typeof openTestDatabase>>
let inUse: Set<string>
let svc: PresetService
beforeEach(async () => {
  t = await openTestDatabase()
  inUse = new Set()
  let n = 0
  svc = new PresetService(new PresetRepository(t.db), {
    isInUse: (id) => inUse.has(id),
    newId: () => `p${++n}`
  })
})
afterEach(() => t.close())

const custom = {
  name: 'Anime: Naruto',
  mediaType: 'anime' as const,
  temperature: 0.5,
  prompt: 'Keep jutsu names in Japanese.',
  glossary: [{ source: 'Konoha', target: 'Folha' }]
}

describe('built-in presets', () => {
  it('provides four immutable presets with media-type-specific temperature and prompt', async () => {
    const list = await svc.list()
    expect(list.filter((p) => p.builtin).map((p) => [p.id, p.mediaType, p.temperature])).toEqual([
      ['builtin:movie', 'Movie', 0.35],
      ['builtin:series', 'Series', 0.35],
      ['builtin:anime', 'Anime', 0.4],
      ['builtin:documentary', 'Documentary', 0.2]
    ])
    for (const p of BUILTIN_PRESETS) {
      expect(p.prompt.length).toBeGreaterThan(100)
      expect(p).toMatchObject({ glossary: [] })
      expect(p).not.toHaveProperty('model')
    }
    expect(Object.isFrozen(BUILTIN_PRESETS[0])).toBe(true)
  })

  it('rejects updates and deletions', async () => {
    await expect(svc.update('builtin:anime', custom)).rejects.toMatchObject({
      code: 'PRESET_READ_ONLY'
    })
    await expect(svc.delete('builtin:anime')).rejects.toMatchObject({ code: 'PRESET_READ_ONLY' })
  })

  it('keeps shared rules consistent across presets', () => {
    const prompt = (id: string): string => BUILTIN_PRESETS.find((p) => p.id === id)!.prompt
    const has = (re: RegExp): string[] =>
      BUILTIN_PRESETS.filter((p) => re.test(p.prompt)).map((p) => p.id)
    const all = BUILTIN_PRESETS.map((p) => p.id)
    const fiction = ['builtin:movie', 'builtin:series', 'builtin:anime']
    expect(has(/nicknames .*forms of address and recurring terms consistent/)).toEqual(all)
    expect(has(/Keep lines short/)).toEqual(all)
    expect(has(/Adapt wordplay, puns and jokes/)).toEqual(fiction)
    // Idioms are enforced by system prompt rule 6, not presets; ensure no duplication.
    expect(has(/Adapt slang|word for word/)).toEqual([])
    expect(has(/Do not censor or soften profanity/)).toEqual(fiction)
    expect(has(/voice and register consistent/)).toEqual(fiction)
    expect(prompt('builtin:anime')).toMatch(/honorifics/)
    expect(prompt('builtin:anime')).toMatch(/culturally specific terms/)
    for (const p of BUILTIN_PRESETS) {
      const lines = p.prompt.split('\n')
      expect(new Set(lines).size).toBe(lines.length)
    }
  })

  it('keeps prompts stable (changes are deliberate)', () => {
    expect(BUILTIN_PRESETS.map((p) => p.prompt)).toMatchSnapshot()
  })
})

describe('custom presets', () => {
  it('creates custom presets from scratch and lists them after built-ins', async () => {
    const p = await svc.create(custom)
    expect(p).toMatchObject({ id: 'p1', builtin: false, mediaType: 'anime', copiedFrom: null })
    expect((await svc.list()).map((x) => x.id)).toEqual([
      'builtin:movie',
      'builtin:series',
      'builtin:anime',
      'builtin:documentary',
      'p1'
    ])
  })

  it('duplicates a built-in or custom preset with a new name', async () => {
    const copy = await svc.duplicate('builtin:anime', 'Meu anime')
    const anime = await svc.get('builtin:anime')
    expect(copy).toMatchObject({
      builtin: false,
      name: 'Meu anime',
      mediaType: 'Anime',
      temperature: anime.temperature,
      prompt: anime.prompt,
      copiedFrom: 'builtin:anime'
    })
    const auto = await svc.duplicate(copy.id)
    expect(auto.name).toBe('Meu anime (copy)')
    expect((await svc.duplicate(copy.id)).name).toBe('Meu anime (copy 2)')
  })

  it('validates input, enforces unique names (including against built-ins), and supports updates', async () => {
    for (const bad of [
      { ...custom, name: ' ' },
      { ...custom, temperature: 2.5 },
      { ...custom, prompt: 'x'.repeat(4001) },
      { ...custom, mediaType: '' },
      { ...custom, mediaType: 'x'.repeat(41) }
    ])
      await expect(svc.create(bad as never)).rejects.toMatchObject({ code: 'INVALID_INPUT' })
    await expect(svc.create({ ...custom, name: 'Anime' })).rejects.toMatchObject({
      code: 'PRESET_NAME_TAKEN'
    })
    const p = await svc.create(custom)
    await expect(svc.create(custom)).rejects.toMatchObject({ code: 'PRESET_NAME_TAKEN' })
    expect((await svc.update(p.id, { ...custom, temperature: 0.9 })).temperature).toBe(0.9)
    await expect(svc.get('nope')).rejects.toMatchObject({ code: 'PRESET_NOT_FOUND' })
  })

  it('rejects deletion while used by an active job', async () => {
    const p = await svc.create(custom)
    inUse.add(p.id)
    await expect(svc.delete(p.id)).rejects.toMatchObject({ code: 'PRESET_IN_USE' })
    inUse.clear()
    await svc.delete(p.id)
    await expect(svc.get(p.id)).rejects.toMatchObject({ code: 'PRESET_NOT_FOUND' })
  })
})

describe('export / import', () => {
  const file = (presets: unknown[]): string =>
    JSON.stringify({ format: 'bakasub-presets', version: 1, exportedAt: 'x', presets })

  it('exports built-in and custom presets; unknown ID throws PRESET_NOT_FOUND', async () => {
    const p = await svc.create(custom)
    const f = await svc.exportPresets(['builtin:anime', p.id])
    expect(f.presets.map((x) => x.name)).toEqual(['Anime', 'Anime: Naruto'])
    await expect(svc.exportPresets(['nope'])).rejects.toMatchObject({ code: 'PRESET_NOT_FOUND' })
    await expect(svc.exportPresets([])).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })

  it('round-trips exported presets as new custom presets with unique names', async () => {
    const p = await svc.create(custom)
    const text = JSON.stringify(await svc.exportPresets(['builtin:anime', p.id]))
    const r = await svc.importPresets(text)
    expect(r.imported.map((x) => [x.name, x.builtin, x.prompt === '' ? 'empty' : 'ok'])).toEqual([
      ['Anime (imported)', false, 'ok'],
      ['Anime: Naruto (imported)', false, 'ok']
    ])
    expect(r.skipped).toEqual([])
    expect((await svc.importPresets(text)).imported.map((x) => x.name)).toEqual([
      'Anime (imported 2)',
      'Anime: Naruto (imported 2)'
    ])
  })

  it("skips existing and duplicate in-file names when onConflict is 'skip'", async () => {
    await svc.create(custom)
    const entry = { ...custom }
    const r = await svc.importPresets(
      file([entry, { ...entry, name: 'Novo' }, { ...entry, name: 'Novo' }]),
      { onConflict: 'skip' }
    )
    expect(r.imported.map((x) => x.name)).toEqual(['Novo'])
    expect(r.skipped).toEqual([
      { index: 0, name: 'Anime: Naruto', reason: 'name-taken' },
      { index: 2, name: 'Novo', reason: 'name-taken' }
    ])
  })

  it('reports invalid entries while importing valid ones', async () => {
    const r = await svc.importPresets(
      file([
        { ...custom, temperature: 7 },
        { ...custom, name: 'Ok' }
      ])
    )
    expect(r.imported.map((x) => x.name)).toEqual(['Ok'])
    expect(r.skipped).toEqual([{ index: 0, name: 'Anime: Naruto', reason: 'temperature' }])
  })

  it('throws INVALID_PRESET_FILE on invalid file without saving anything', async () => {
    await expect(svc.importPresets('{')).rejects.toMatchObject({ code: 'INVALID_PRESET_FILE' })
    expect((await svc.list()).filter((p) => !p.builtin)).toEqual([])
  })
})
