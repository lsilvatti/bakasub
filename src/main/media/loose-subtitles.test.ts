import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  discoverLooseSubtitles,
  normalizeSubtitleLangToken,
  parseLooseSubtitleFilename
} from './loose-subtitles'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) rmSync(tempDirs.pop()!, { recursive: true, force: true })
})

function tempDir(files: readonly string[] = []): string {
  const dir = mkdtempSync(join(tmpdir(), 'bakasub-loose-'))
  tempDirs.push(dir)
  for (const f of files) writeFileSync(join(dir, f), '')
  return dir
}

describe('normalizeSubtitleLangToken', () => {
  it('normalizes ISO 639-1, ISO 639-2, pob and regional tags', () => {
    expect(normalizeSubtitleLangToken('pt-BR')).toBe('pt-BR')
    expect(normalizeSubtitleLangToken('pt_br')).toBe('pt-BR')
    expect(normalizeSubtitleLangToken('pob')).toBe('pt-BR')
    expect(normalizeSubtitleLangToken('por')).toBe('pt')
    expect(normalizeSubtitleLangToken('eng')).toBe('en')
    expect(normalizeSubtitleLangToken('jpn')).toBe('ja')
    expect(normalizeSubtitleLangToken('es-419')).toBe('es-419')
    expect(normalizeSubtitleLangToken('zh-Hans')).toBe('zh-Hans')
    expect(normalizeSubtitleLangToken('und')).toBeNull()
    expect(normalizeSubtitleLangToken('Commentary')).toBeNull()
    expect(normalizeSubtitleLangToken('WEB')).toBeNull()
  })

  it('reads language names and aliases used in release and file names', () => {
    expect(normalizeSubtitleLangToken('Portuguese')).toBe('pt')
    expect(normalizeSubtitleLangToken('Brazilian')).toBe('pt-BR')
    expect(normalizeSubtitleLangToken('Brazilian Portuguese')).toBe('pt-BR')
    expect(normalizeSubtitleLangToken('Portuguese (Brazil)')).toBe('pt-BR')
    expect(normalizeSubtitleLangToken('Português (Brasil)')).toBe('pt-BR')
    expect(normalizeSubtitleLangToken('ptbr')).toBe('pt-BR')
    expect(normalizeSubtitleLangToken('Portuguese (Portugal)')).toBe('pt-PT')
    expect(normalizeSubtitleLangToken('English')).toBe('en')
    expect(normalizeSubtitleLangToken('Commentary')).toBeNull()
  })
})

describe('parseLooseSubtitleFilename', () => {
  it('parses real subtitle filenames including language, forced, sdh and no-language', () => {
    expect(parseLooseSubtitleFilename('Show.S01E01.pt-BR.ass', 'Show.S01E01')).toEqual({
      format: 'ass',
      language: 'pt-BR',
      forced: false,
      sdh: false
    })

    expect(parseLooseSubtitleFilename('Show.S01E01.en.forced.srt', 'Show.S01E01')).toEqual({
      format: 'srt',
      language: 'en',
      forced: true,
      sdh: false
    })

    expect(parseLooseSubtitleFilename('Show.S01E01.en.sdh.vtt', 'Show.S01E01')).toEqual({
      format: 'vtt',
      language: 'en',
      forced: false,
      sdh: true
    })

    expect(parseLooseSubtitleFilename('Show.S01E01.pt-BR.forced.sdh.ssa', 'Show.S01E01')).toEqual({
      format: 'ssa',
      language: 'pt-BR',
      forced: true,
      sdh: true
    })

    // No language: <base>.srt and <base>.forced.srt
    expect(parseLooseSubtitleFilename('Show.S01E01.srt', 'Show.S01E01')).toEqual({
      format: 'srt',
      language: null,
      forced: false,
      sdh: false
    })

    expect(parseLooseSubtitleFilename('Show.S01E01.forced.srt', 'Show.S01E01')).toEqual({
      format: 'srt',
      language: null,
      forced: true,
      sdh: false
    })

    // Disambiguates .hi (Hindi vs Hearing Impaired)
    expect(parseLooseSubtitleFilename('Show.S01E01.en.hi.srt', 'Show.S01E01')).toEqual({
      format: 'srt',
      language: 'en',
      forced: false,
      sdh: true
    })
    expect(parseLooseSubtitleFilename('Show.S01E01.hi.srt', 'Show.S01E01')).toEqual({
      format: 'srt',
      language: 'hi',
      forced: false,
      sdh: false
    })

    // Numeric track index alongside language (e.g. extractedForPlayer)
    expect(parseLooseSubtitleFilename('Show.S01E01.en.1.srt', 'Show.S01E01')).toEqual({
      format: 'srt',
      language: 'en',
      forced: false,
      sdh: false
    })
  })

  it('recognizes loose files named after the language instead of its code', () => {
    expect(parseLooseSubtitleFilename('Show.S01E01.Brazilian.srt', 'Show.S01E01')).toEqual({
      format: 'srt',
      language: 'pt-BR',
      forced: false,
      sdh: false
    })
    expect(parseLooseSubtitleFilename('Show.S01E01.Portuguese.forced.srt', 'Show.S01E01')).toEqual({
      format: 'srt',
      language: 'pt',
      forced: true,
      sdh: false
    })
    expect(parseLooseSubtitleFilename('Show.S01E01.ptbr.ass', 'Show.S01E01')).toEqual({
      format: 'ass',
      language: 'pt-BR',
      forced: false,
      sdh: false
    })
  })

  it('rejects unrelated files, neighboring episodes, and non-language tags', () => {
    expect(parseLooseSubtitleFilename('Show.S01E010.pt-BR.srt', 'Show.S01E01')).toBeNull()
    expect(parseLooseSubtitleFilename('Show.S01E02.pt-BR.srt', 'Show.S01E01')).toBeNull()
    expect(parseLooseSubtitleFilename('Show.S01E01.Commentary.srt', 'Show.S01E01')).toBeNull()
    expect(parseLooseSubtitleFilename('Show.S01E01.pt-BR.txt', 'Show.S01E01')).toBeNull()
    expect(parseLooseSubtitleFilename('Avatar.2022.pt-BR.srt', 'Avatar')).toBeNull()
    expect(parseLooseSubtitleFilename('Show.S01E01.mkv', 'Show.S01E01')).toBeNull()
  })
})

describe('discoverLooseSubtitles', () => {
  const video = (dir: string): string => join(dir, 'Show.S01E01.mkv')

  it('lists compatible loose files of the video, with language, flags and BakaSub outputs', async () => {
    const dir = tempDir([
      'Show.S01E01.mkv',
      'Show.S01E01.en.srt',
      'Show.S01E01.pt-BR.forced.ass',
      'Show.S01E01.pt-BR.bakasub.srt',
      'Show.S01E01.es.sdh.vtt',
      'Show.S01E02.en.srt',
      'Show.S01E010.en.srt',
      'Show.S01E01.en.txt',
      'Show.S01E01.Commentary.srt'
    ])
    const found = await discoverLooseSubtitles(video(dir))
    expect(found).toEqual([
      {
        path: join(dir, 'Show.S01E01.en.srt'),
        format: 'srt',
        language: 'en',
        forced: false,
        sdh: false,
        bakasubOutput: false
      },
      {
        path: join(dir, 'Show.S01E01.es.sdh.vtt'),
        format: 'vtt',
        language: 'es',
        forced: false,
        sdh: true,
        bakasubOutput: false
      },
      {
        path: join(dir, 'Show.S01E01.pt-BR.bakasub.srt'),
        format: 'srt',
        language: 'pt-BR',
        forced: false,
        sdh: false,
        bakasubOutput: true
      },
      {
        path: join(dir, 'Show.S01E01.pt-BR.forced.ass'),
        format: 'ass',
        language: 'pt-BR',
        forced: true,
        sdh: false,
        bakasubOutput: false
      }
    ])
  })

  it('flags the app-generated name for the target language as a BakaSub output', async () => {
    const dir = tempDir(['Show.S01E01.mkv', 'Show.S01E01.pt-BR.srt', 'Show.S01E01.en.srt'])
    const found = await discoverLooseSubtitles(video(dir), { targetLang: 'pt-BR' })
    expect(found.map((c) => [c.language, c.bakasubOutput])).toEqual([
      ['en', false],
      ['pt-BR', true]
    ])
    const without = await discoverLooseSubtitles(video(dir))
    expect(without.every((c) => !c.bakasubOutput)).toBe(true)
  })

  it('does not recurse into subfolders', async () => {
    const dir = tempDir(['Show.S01E01.mkv'])
    mkdirSync(join(dir, 'Subs'))
    writeFileSync(join(dir, 'Subs', 'Show.S01E01.en.srt'), '')
    mkdirSync(join(dir, 'Show.S01E01.fr.srt'))
    expect(await discoverLooseSubtitles(video(dir))).toEqual([])
  })

  it('returns an empty list and logs when the folder cannot be read', async () => {
    const log = { warn: vi.fn() }
    const missing = join(tempDir(), 'gone', 'Show.S01E01.mkv')
    expect(await discoverLooseSubtitles(missing, { log })).toEqual([])
    expect(log.warn).toHaveBeenCalledTimes(1)

    const denied = vi.fn().mockRejectedValue(Object.assign(new Error('x'), { code: 'EACCES' }))
    expect(await discoverLooseSubtitles('/nas/Show.S01E01.mkv', { readdir: denied, log })).toEqual(
      []
    )
    expect(log.warn).toHaveBeenCalledTimes(2)
    expect(log.warn.mock.calls[1][0]).toContain('EACCES')
  })

  it('reads nothing outside the confinement roots', async () => {
    const dir = tempDir(['Show.S01E01.mkv', 'Show.S01E01.en.srt'])
    const log = { warn: vi.fn() }
    const readdir = vi.fn()

    const denyAll = vi.fn().mockRejectedValue(new Error('outside-roots'))
    expect(await discoverLooseSubtitles(video(dir), { confine: denyAll, readdir, log })).toEqual([])
    expect(readdir).not.toHaveBeenCalled()

    // A subtitle that resolves outside the roots (e.g. a symlink) is dropped, the others stay.
    const outside = tempDir(['target.srt'])
    symlinkSync(join(outside, 'target.srt'), join(dir, 'Show.S01E01.fr.srt'))
    const confine = async (p: string): Promise<string> => {
      if (p.endsWith('.fr.srt')) throw new Error('outside-roots')
      return p
    }
    const found = await discoverLooseSubtitles(video(dir), { confine, log })
    expect(found.map((c) => c.language)).toEqual(['en'])
  })
})
