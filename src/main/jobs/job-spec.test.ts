import { chmodSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { TEST_PRESET, testPresetSource } from '../presets/test-presets'
import { AppError } from '../errors'
import type { JobCreateRequest } from '../../shared/ipc-contract'
import { jobMemoryMode, resolveJobSpec, specInputPaths } from './job-spec'

let dir: string
const presets = testPresetSource()
beforeAll(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bakasub-spec-')))
  writeFileSync(join(dir, 'ep01.mkv'), 'mkv')
  writeFileSync(join(dir, 'ep01.en.srt'), 'srt')
  writeFileSync(join(dir, 'ep01.pt-BR.ass'), 'ass')
  mkdirSync(join(dir, 'out'))
})

describe('resolveJobSpec', () => {
  it('translate: freezes resolved preset, profile default targetLang, filename sourceLang, and sibling outputDir', async () => {
    const s = await resolveJobSpec(
      { kind: 'translate', source: join(dir, 'ep01.en.srt'), presetId: 'p-test' },
      presets
    )
    expect(s).toEqual({
      kind: 'translate',
      source: join(dir, 'ep01.en.srt'),
      sourceSize: 3,
      preset: {
        id: 'p-test',
        name: 'P',
        mediaType: 'anime',
        model: 'a/b',
        glossary: TEST_PRESET.glossary,
        temperature: 0.3,
        prompt: 'Keep honorifics.'
      },
      targetLang: 'pt-BR',
      sourceLang: 'en',
      outputDir: dir,
      confirmBeforeTranslate: true,
      memory: 'use'
    })
  })

  it("freezes memory: 'skip' in spec and rejects unknown values with INVALID_INPUT", async () => {
    const base = {
      kind: 'translate' as const,
      source: join(dir, 'ep01.en.srt'),
      presetId: 'p-test'
    }
    expect(await resolveJobSpec({ ...base, memory: 'skip' }, presets)).toMatchObject({
      memory: 'skip'
    })
    await expect(
      resolveJobSpec({ ...base, memory: 'clear' } as never, presets)
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })

  it('cleanup is frozen in translate and pipeline specs', async () => {
    const cleanup = {
      hearingImpaired: true,
      keepLyrics: false,
      removeTags: false,
      removeEmoji: true
    }
    const translate = { kind: 'translate' as const, source: join(dir, 'ep01.en.srt') }
    expect(
      await resolveJobSpec({ ...translate, presetId: 'p-test', cleanup }, presets)
    ).toMatchObject({ cleanup })
    expect(
      await resolveJobSpec(
        {
          kind: 'pipeline',
          source: join(dir, 'ep01.mkv'),
          trackId: 2,
          presetId: 'p-test',
          cleanup
        },
        presets
      )
    ).toMatchObject({ cleanup })
  })

  it('no cleanup in the spec when none was asked for, or every option is off', async () => {
    const base = {
      kind: 'translate' as const,
      source: join(dir, 'ep01.en.srt'),
      presetId: 'p-test'
    }
    expect(await resolveJobSpec(base, presets)).not.toHaveProperty('cleanup')
    // `keepLyrics` alone performs no cleanup.
    const off = { hearingImpaired: false, keepLyrics: true, removeTags: false, removeEmoji: false }
    expect(await resolveJobSpec({ ...base, cleanup: off }, presets)).not.toHaveProperty('cleanup')
  })

  it.each([
    ['a missing option', { hearingImpaired: true, keepLyrics: true, removeTags: true }],
    ['a non-boolean', { hearingImpaired: 'yes', keepLyrics: 1, removeTags: 0, removeEmoji: 0 }],
    ['not an object', true]
  ])('cleanup with %s is INVALID_INPUT', async (_name, cleanup) => {
    await expect(
      resolveJobSpec(
        {
          kind: 'translate',
          source: join(dir, 'ep01.en.srt'),
          presetId: 'p-test',
          cleanup
        } as never,
        presets
      )
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })

  it('jobMemoryMode: defaults legacy jobs without the field to use and returns undefined for non-translation jobs', () => {
    expect(jobMemoryMode({ kind: 'translate' })).toBe('use')
    expect(jobMemoryMode({ kind: 'pipeline', memory: 'skip' })).toBe('skip')
    expect(jobMemoryMode({ kind: 'extract' })).toBeUndefined()
    expect(jobMemoryMode(null)).toBeUndefined()
  })

  it('pipeline: applies default options and canonicalizes explicit sourceLang', async () => {
    const s = await resolveJobSpec(
      {
        kind: 'pipeline',
        source: join(dir, 'ep01.mkv'),
        trackId: 2,
        presetId: 'p-test',
        targetLang: 'es-419',
        sourceLang: 'EN'
      },
      presets
    )
    expect(s).toMatchObject({
      kind: 'pipeline',
      trackId: 2,
      targetLang: 'es-419',
      sourceLang: 'en',
      outputDir: dir,
      setDefault: true,
      keepOriginalSubtitles: true,
      outputMode: 'mux',
      confirmBeforeTranslate: true,
      memory: 'use'
    })
  })

  it('pipeline: resolves outputMode, migrates alsoWriteSubtitle, and ignores legacy overwrite', async () => {
    const req = {
      kind: 'pipeline' as const,
      source: join(dir, 'ep01.mkv'),
      trackId: 2,
      presetId: 'p-test',
      targetLang: 'pt-BR'
    }
    const mode = async (options?: object): Promise<unknown> =>
      (await resolveJobSpec({ ...req, options }, presets)) as unknown
    expect(await mode()).toMatchObject({ outputMode: 'mux' })
    expect(await mode({ alsoWriteSubtitle: true })).toMatchObject({ outputMode: 'both' })
    expect(await mode({ alsoWriteSubtitle: false })).toMatchObject({ outputMode: 'mux' })
    expect(await mode({ outputMode: 'subtitle' })).toMatchObject({ outputMode: 'subtitle' })
    // Explicit outputMode overrides the legacy option.
    expect(await mode({ outputMode: 'subtitle', alsoWriteSubtitle: true })).toMatchObject({
      outputMode: 'subtitle'
    })
    expect(await mode({ overwrite: true })).not.toHaveProperty('overwrite')
    await expect(mode({ outputMode: 'nope' })).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })

  it('extract: uses default naming (player for single track, track for multiple) and respects explicit naming', async () => {
    const ex = (trackIds: number[], options?: object): Promise<unknown> =>
      resolveJobSpec({ kind: 'extract', source: join(dir, 'ep01.mkv'), trackIds, options }, presets)
    expect(await ex([2])).toMatchObject({ naming: 'player' })
    expect(await ex([2, 3])).toMatchObject({ naming: 'track' })
    expect(await ex([2, 3], { naming: 'player' })).toMatchObject({ naming: 'player' })
    expect(await ex([2], { naming: 'track' })).toMatchObject({ naming: 'track' })
  })

  it('mux: canonicalizes provided language and derives default track name', async () => {
    const s = await resolveJobSpec(
      {
        kind: 'mux',
        source: join(dir, 'ep01.mkv'),
        subtitles: [{ path: join(dir, 'ep01.pt-BR.ass'), language: 'pt-br' }]
      },
      presets
    )
    expect(s).toMatchObject({
      kind: 'mux',
      subtitles: [
        {
          path: join(dir, 'ep01.pt-BR.ass'),
          language: 'pt-BR',
          name: 'Brazilian Portuguese',
          default: true
        }
      ],
      setDefault: true
    })
  })

  it('extract: deduplicates trackIds and rejects empty lists', async () => {
    const s = await resolveJobSpec(
      { kind: 'extract', source: join(dir, 'ep01.mkv'), trackIds: [3, 2, 3] },
      presets
    )
    expect(s).toMatchObject({ kind: 'extract', trackIds: [2, 3] })
    await expect(
      resolveJobSpec({ kind: 'extract', source: join(dir, 'ep01.mkv'), trackIds: [] }, presets)
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })

  it('rejects invalid paths (wrong extension for kind, relative path) and ignores legacy outputDir', async () => {
    await expect(
      resolveJobSpec(
        { kind: 'translate', source: join(dir, 'ep01.mkv'), presetId: 'p-test' },
        presets
      )
    ).rejects.toMatchObject({ code: 'INVALID_PATH' })
    await expect(
      resolveJobSpec({ kind: 'extract', source: 'ep01.mkv', trackIds: [1] }, presets)
    ).rejects.toMatchObject({ code: 'INVALID_PATH' })
    // Legacy client-requested outputDir is ignored; outputs are always written next to the source.
    expect(
      await resolveJobSpec(
        {
          kind: 'extract',
          source: join(dir, 'ep01.mkv'),
          trackIds: [1],
          outputDir: join(dir, 'nope')
        } as JobCreateRequest,
        presets
      )
    ).toMatchObject({ outputDir: dir })
  })

  it.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
    'rejects read-only source directories (e.g. :ro volume) with OUTPUT_NOT_WRITABLE',
    async () => {
      const ro = join(dir, 'read-only')
      mkdirSync(ro)
      writeFileSync(join(ro, 'ep.mkv'), 'MKV')
      chmodSync(ro, 0o555)
      try {
        await expect(
          resolveJobSpec({ kind: 'extract', source: join(ro, 'ep.mkv'), trackIds: [1] }, presets)
        ).rejects.toMatchObject({ code: 'OUTPUT_NOT_WRITABLE' })
      } finally {
        chmodSync(ro, 0o755)
      }
    }
  )

  it('rejects invalid job kind and invalid target language with INVALID_INPUT', async () => {
    await expect(resolveJobSpec({ kind: 'nope' } as never, presets)).rejects.toMatchObject({
      code: 'INVALID_INPUT'
    })
    await expect(
      resolveJobSpec(
        {
          kind: 'translate',
          source: join(dir, 'ep01.en.srt'),
          presetId: 'p-test',
          targetLang: 'xx yy'
        },
        presets
      )
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })

  it('uses default preset and prefers request model/language over settings defaults', async () => {
    const builtin = { ...TEST_PRESET, id: 'builtin:anime' }
    const src = testPresetSource([builtin], { model: 'm/default', targetLang: 'es' })
    const s = await resolveJobSpec({ kind: 'translate', source: join(dir, 'ep01.en.srt') }, src)
    expect(s).toMatchObject({
      preset: { id: 'builtin:anime', model: 'm/default' },
      targetLang: 'es'
    })
    const s2 = await resolveJobSpec(
      {
        kind: 'translate',
        source: join(dir, 'ep01.en.srt'),
        targetLang: 'fr',
        model: 'm/picked'
      },
      src
    )
    expect(s2).toMatchObject({ targetLang: 'fr', preset: { model: 'm/picked' } })
  })

  it('rejects with MODEL_NOT_SET when neither request nor default provides a model', async () => {
    const src = testPresetSource([TEST_PRESET], { model: null })
    await expect(
      resolveJobSpec({ kind: 'translate', source: join(dir, 'ep01.en.srt') }, src)
    ).rejects.toMatchObject({ code: 'MODEL_NOT_SET' })
  })

  it('rejects with TARGET_LANG_NOT_SET when neither request nor default provides a target language', async () => {
    const src = testPresetSource([TEST_PRESET], { targetLang: null })
    await expect(
      resolveJobSpec({ kind: 'translate', source: join(dir, 'ep01.en.srt') }, src)
    ).rejects.toMatchObject({ code: 'TARGET_LANG_NOT_SET' })
    const s = await resolveJobSpec(
      { kind: 'translate', source: join(dir, 'ep01.en.srt'), targetLang: 'ja' },
      src
    )
    expect(s).toMatchObject({ targetLang: 'ja' })
  })

  it('user notes: trims whitespace, omits blank strings, and enforces length limit', async () => {
    const s = await resolveJobSpec(
      { kind: 'translate', source: join(dir, 'ep01.en.srt'), notes: '  Naruto, ep. 3  ' },
      presets
    )
    expect(s).toMatchObject({ notes: 'Naruto, ep. 3' })
    const s2 = await resolveJobSpec(
      { kind: 'translate', source: join(dir, 'ep01.en.srt'), notes: '  ' },
      presets
    )
    expect('notes' in s2).toBe(false)
    await expect(
      resolveJobSpec(
        { kind: 'translate', source: join(dir, 'ep01.en.srt'), notes: 'x'.repeat(4001) },
        presets
      )
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })

  it('media context: the Main looks the details up and freezes them in the spec', async () => {
    const lookup = vi.fn(async () => ({
      details: {
        provider: 'tmdb' as const,
        id: 7,
        kind: 'series' as const,
        title: 'Frieren',
        genres: [],
        synopsis: 'syn'
      },
      episode: { season: 1, episode: 5, title: 'E5' }
    }))
    const s = await resolveJobSpec(
      {
        kind: 'translate',
        source: join(dir, 'ep01.en.srt'),
        media: { ref: { provider: 'tmdb', id: 7, kind: 'series' }, season: 1, episode: 5 }
      },
      presets,
      { lookup }
    )
    expect(lookup).toHaveBeenCalledWith(
      { provider: 'tmdb', id: 7, kind: 'series' },
      { season: 1, episode: 5 }
    )
    expect(s).toMatchObject({
      media: { details: { id: 7, title: 'Frieren' }, episode: { episode: 5 } }
    })
  })

  it('media lookup failure: no details, the reason is frozen and the error is reported', async () => {
    const onError = vi.fn()
    const s = await resolveJobSpec(
      {
        kind: 'translate',
        source: join(dir, 'ep01.en.srt'),
        media: { ref: { provider: 'tmdb', id: 7, kind: 'movie' } }
      },
      presets,
      {
        lookup: async () => Promise.reject(new AppError('TMDB_KEY_MISSING', 'no key')),
        onError
      }
    )
    expect(s).not.toHaveProperty('media')
    // The code, not a sentence: the interface says it in the app language.
    expect(s).toMatchObject({ mediaUnavailable: 'TMDB_KEY_MISSING' })
    expect(onError).toHaveBeenCalled()
  })

  it('media requested without a lookup service: the reason is frozen too', async () => {
    const s = await resolveJobSpec(
      {
        kind: 'pipeline',
        source: join(dir, 'ep01.mkv'),
        trackId: 2,
        media: { ref: { provider: 'tmdb', id: 7, kind: 'movie' } }
      },
      presets
    )
    expect(s).toMatchObject({ mediaUnavailable: 'INTERNAL' })
  })

  it('no media requested: no details and no reason', async () => {
    const s = await resolveJobSpec({ kind: 'translate', source: join(dir, 'ep01.en.srt') }, presets)
    expect(s).not.toHaveProperty('media')
    expect(s).not.toHaveProperty('mediaUnavailable')
  })

  it('media ref is validated', async () => {
    await expect(
      resolveJobSpec(
        {
          kind: 'translate',
          source: join(dir, 'ep01.en.srt'),
          media: { ref: { provider: 'imdb', id: -1, kind: 'movie' } } as never
        },
        presets
      )
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })
})

describe('resolveJobSpec: pipeline with an external subtitle', () => {
  const base = { kind: 'pipeline' as const, presetId: 'p-test' }

  it('freezes path, size and format; sourceLang from the file name; no trackId', async () => {
    const s = await resolveJobSpec(
      { ...base, source: join(dir, 'ep01.mkv'), subtitle: { path: join(dir, 'ep01.en.srt') } },
      presets
    )
    expect(s).toMatchObject({
      kind: 'pipeline',
      source: join(dir, 'ep01.mkv'),
      externalSubtitle: {
        path: join(dir, 'ep01.en.srt'),
        size: 3,
        format: 'srt',
        includeInMux: false
      },
      sourceLang: 'en'
    })
    expect(s).not.toHaveProperty('trackId')
  })

  it('the given language beats the file name; the request sourceLang beats both', async () => {
    const source = join(dir, 'ep01.mkv')
    const path = join(dir, 'ep01.en.srt')
    expect(
      await resolveJobSpec({ ...base, source, subtitle: { path, language: 'ja' } }, presets)
    ).toMatchObject({ sourceLang: 'ja' })
    expect(
      await resolveJobSpec(
        { ...base, source, sourceLang: 'ko', subtitle: { path, language: 'ja' } },
        presets
      )
    ).toMatchObject({ sourceLang: 'ko' })
  })

  it('includeSourceSubtitle only applies when an MKV is written', async () => {
    const req = {
      ...base,
      source: join(dir, 'ep01.mkv'),
      subtitle: { path: join(dir, 'ep01.pt-BR.ass') }
    }
    expect(
      await resolveJobSpec({ ...req, options: { includeSourceSubtitle: true } }, presets)
    ).toMatchObject({ externalSubtitle: { format: 'ass', includeInMux: true } })
    expect(
      await resolveJobSpec(
        { ...req, options: { includeSourceSubtitle: true, outputMode: 'subtitle' } },
        presets
      )
    ).toMatchObject({ externalSubtitle: { includeInMux: false } })
  })

  it('freezes the sync risk of a downloaded subtitle and validates it', async () => {
    const source = join(dir, 'ep01.mkv')
    const path = join(dir, 'ep01.en.srt')
    const syncRisk = { frameRates: { subtitle: 25, video: 23.976 } }
    expect(
      await resolveJobSpec({ ...base, source, subtitle: { path, syncRisk } }, presets)
    ).toMatchObject({ externalSubtitle: { syncRisk } })
    expect(
      await resolveJobSpec({ ...base, source, subtitle: { path, syncRisk: {} } }, presets)
    ).toMatchObject({ externalSubtitle: { syncRisk: {} } })
    expect(
      await resolveJobSpec({ ...base, source, subtitle: { path } }, presets)
    ).not.toHaveProperty('externalSubtitle.syncRisk')
    await expect(
      resolveJobSpec(
        {
          ...base,
          source,
          subtitle: { path, syncRisk: { frameRates: { subtitle: -1, video: 24 } } }
        },
        presets
      )
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })

  it('requires exactly one of trackId and subtitle', async () => {
    const source = join(dir, 'ep01.mkv')
    await expect(resolveJobSpec({ ...base, source }, presets)).rejects.toMatchObject({
      code: 'INVALID_INPUT'
    })
    await expect(
      resolveJobSpec(
        { ...base, source, trackId: 2, subtitle: { path: join(dir, 'ep01.en.srt') } },
        presets
      )
    ).rejects.toMatchObject({ code: 'INVALID_INPUT' })
  })

  it('the external subtitle goes through the same path guard (extension, existence)', async () => {
    const source = join(dir, 'ep01.mkv')
    await expect(
      resolveJobSpec({ ...base, source, subtitle: { path: source } }, presets)
    ).rejects.toMatchObject({ code: 'INVALID_PATH', message: 'extension' })
    await expect(
      resolveJobSpec({ ...base, source, subtitle: { path: join(dir, 'nope.srt') } }, presets)
    ).rejects.toMatchObject({ code: 'INVALID_PATH', message: 'not-found' })
  })
})

describe('specInputPaths', () => {
  it('source, external subtitle and mux subtitles; tolerant of old or broken specs', () => {
    expect(
      specInputPaths({ kind: 'pipeline', source: '/v.mkv', externalSubtitle: { path: '/c/1.srt' } })
    ).toEqual(['/v.mkv', '/c/1.srt'])
    expect(
      specInputPaths({ kind: 'mux', source: '/v.mkv', subtitles: [{ path: '/a.srt' }, null, {}] })
    ).toEqual(['/v.mkv', '/a.srt'])
    expect(specInputPaths({ kind: 'pipeline', source: '/v.mkv', trackId: 2 })).toEqual(['/v.mkv'])
    for (const broken of [
      null,
      'x',
      42,
      {},
      { source: 7, externalSubtitle: null, subtitles: 'no' }
    ])
      expect(specInputPaths(broken)).toEqual([])
  })
})
