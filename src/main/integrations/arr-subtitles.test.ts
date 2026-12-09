import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { LibrarySubtitle } from '../../shared/ipc-contract'
import {
  buildEmbeddedSubtitles,
  createDirScanner,
  DIR_CACHE_MAX_ENTRIES,
  isCoveredBySubtitles,
  matchesTargetLanguage,
  normalizeSubtitleLangToken,
  parseLooseSubtitleFilename
} from './arr-subtitles'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
})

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

  it('rejects unrelated files, neighboring episodes, and non-language tags', () => {
    expect(parseLooseSubtitleFilename('Show.S01E010.pt-BR.srt', 'Show.S01E01')).toBeNull()
    expect(parseLooseSubtitleFilename('Show.S01E02.pt-BR.srt', 'Show.S01E01')).toBeNull()
    expect(parseLooseSubtitleFilename('Show.S01E01.Commentary.srt', 'Show.S01E01')).toBeNull()
    expect(parseLooseSubtitleFilename('Show.S01E01.pt-BR.txt', 'Show.S01E01')).toBeNull()
    expect(parseLooseSubtitleFilename('Avatar.2022.pt-BR.srt', 'Avatar')).toBeNull()
    expect(parseLooseSubtitleFilename('Show.S01E01.mkv', 'Show.S01E01')).toBeNull()
  })
})

describe('coverage language matching', () => {
  it('matches exact and base languages while respecting conflicting regional variants', () => {
    expect(matchesTargetLanguage('pt-BR', 'pt-BR')).toBe(true)
    expect(matchesTargetLanguage('pt', 'pt-BR')).toBe(true) // e.g. MKV `por` -> `pt`
    expect(matchesTargetLanguage('pt-BR', 'pt')).toBe(true)
    expect(matchesTargetLanguage('pt-PT', 'pt-BR')).toBe(false)
    expect(matchesTargetLanguage('zh-Hant', 'zh-Hans')).toBe(false)
    expect(matchesTargetLanguage(null, 'pt-BR')).toBe(false)
  })

  it('counts non-forced target subtitles and excludes forced subtitles', () => {
    const onlyForced: LibrarySubtitle[] = [
      {
        source: 'external',
        language: 'pt-BR',
        forced: true,
        sdh: false,
        format: 'srt',
        path: '/tv/ep1.pt-BR.forced.srt'
      },
      { source: 'embedded', language: 'en', forced: false, sdh: false }
    ]
    expect(isCoveredBySubtitles(onlyForced, 'pt-BR')).toBe(false)

    const withSdh: LibrarySubtitle[] = [
      ...onlyForced,
      {
        source: 'external',
        language: 'pt-BR',
        forced: false,
        sdh: true,
        format: 'srt',
        path: '/tv/ep1.pt-BR.sdh.srt'
      }
    ]
    expect(isCoveredBySubtitles(withSdh, 'pt-BR')).toBe(true)

    const withEmbeddedBakaSub = buildEmbeddedSubtitles(['en', 'pt-BR'])
    expect(isCoveredBySubtitles(withEmbeddedBakaSub, 'pt-BR')).toBe(true)
  })
})

describe('createDirScanner', () => {
  it('executes exactly 4 readdir calls for 100 episodes across 4 folders', async () => {
    const filesByDir = new Map<string, string[]>()
    const episodePaths: string[] = []
    for (let s = 1; s <= 4; s++) {
      const dir = `/media/Show/Season 0${s}`
      const entries: string[] = []
      for (let e = 1; e <= 25; e++) {
        const ep = `S0${s}E${String(e).padStart(2, '0')}`
        entries.push(`Show.${ep}.mkv`)
        if (e % 2 === 0) entries.push(`Show.${ep}.pt-BR.ass`)
        episodePaths.push(`${dir}/Show.${ep}.mkv`)
      }
      filesByDir.set(dir, entries)
    }

    const readdir = vi.fn(async (dir: string) => filesByDir.get(dir) ?? [])
    const scanner = createDirScanner({ readdir })
    const results = await Promise.all(
      episodePaths.map((p) => scanner.scanFile(p, buildEmbeddedSubtitles(['en'])))
    )

    expect(readdir).toHaveBeenCalledTimes(4)
    expect(results).toHaveLength(100)
    expect(results[0].fileMissing).toBe(false)
    expect(results[0].subtitles).toHaveLength(1)
    expect(results[1].subtitles).toEqual([
      { source: 'embedded', language: 'en', forced: false, sdh: false },
      {
        source: 'external',
        language: 'pt-BR',
        forced: false,
        sdh: false,
        format: 'ass',
        path: '/media/Show/Season 01/Show.S01E02.pt-BR.ass'
      }
    ])
  })

  it('marks missing mapped paths with fileMissing: true and handles real filesystem', async () => {
    const root = mkdtempSync(join(tmpdir(), 'bakasub-subscan-'))
    tempDirs.push(root)
    const seasonDir = join(root, 'Season 01')
    mkdirSync(seasonDir)
    const ep1 = join(seasonDir, 'Show.S01E01.mkv')
    const epMissing = join(seasonDir, 'Show.S01E99.mkv')
    writeFileSync(ep1, '')
    writeFileSync(join(seasonDir, 'Show.S01E01.pt-BR.ass'), '')
    writeFileSync(join(seasonDir, 'Show.S01E01.en.forced.srt'), '')
    writeFileSync(join(seasonDir, 'Show.S01E01.srt'), '')

    const scanner = createDirScanner()
    const okScan = await scanner.scanFile(ep1, buildEmbeddedSubtitles(['ja']))
    expect(okScan.fileMissing).toBe(false)
    expect(okScan.warnings).toEqual([])
    expect(okScan.subtitles).toEqual([
      { source: 'embedded', language: 'ja', forced: false, sdh: false },
      {
        source: 'external',
        language: 'en',
        forced: true,
        sdh: false,
        format: 'srt',
        path: join(seasonDir, 'Show.S01E01.en.forced.srt')
      },
      {
        source: 'external',
        language: 'pt-BR',
        forced: false,
        sdh: false,
        format: 'ass',
        path: join(seasonDir, 'Show.S01E01.pt-BR.ass')
      },
      {
        source: 'external',
        language: null,
        forced: false,
        sdh: false,
        format: 'srt',
        path: join(seasonDir, 'Show.S01E01.srt')
      }
    ])

    const missingFileScan = await scanner.scanFile(epMissing, [])
    expect(missingFileScan.fileMissing).toBe(true)

    const missingFolderScan = await scanner.scanFile('/nonexistent/folder/Show.S01E01.mkv', [
      { source: 'embedded', language: 'en', forced: false, sdh: false }
    ])
    expect(missingFolderScan.fileMissing).toBe(true)
    expect(missingFolderScan.warnings).toEqual([])
    expect(missingFolderScan.subtitles).toEqual([
      { source: 'embedded', language: 'en', forced: false, sdh: false }
    ])
  })

  it('returns empty external subtitles and a warning when folder lacks read permission (EACCES)', async () => {
    const warn = vi.fn()
    const readdir = vi.fn(async () => {
      const err = new Error('EACCES: permission denied') as NodeJS.ErrnoException
      err.code = 'EACCES'
      throw err
    })
    const scanner = createDirScanner({ readdir, log: { warn } })
    const res = await scanner.scanFile(
      '/restricted/Show/Season 01/Show.S01E01.mkv',
      buildEmbeddedSubtitles(['en'])
    )

    expect(res.fileMissing).toBe(false)
    expect(res.warnings).toEqual([
      { code: 'folder-unreadable', path: '/restricted/Show/Season 01' }
    ])
    expect(res.subtitles).toEqual([
      { source: 'embedded', language: 'en', forced: false, sdh: false }
    ])
    expect(warn).toHaveBeenCalledTimes(1)
  })
})

describe('createDirScanner file existence and LRU', () => {
  it('distinguishes Sub.mkv from sub.mkv on POSIX paths', async () => {
    const readdir = vi.fn(async () => ['sub.mkv'])
    const scanner = createDirScanner({ readdir })
    expect((await scanner.scanFile('/media/Sub.mkv', [])).fileMissing).toBe(true)
    expect((await scanner.scanFile('/media/sub.mkv', [])).fileMissing).toBe(false)
  })

  it('stays case-insensitive on Windows paths', async () => {
    const readdir = vi.fn(async () => ['sub.mkv'])
    const scanner = createDirScanner({ readdir })
    expect((await scanner.scanFile('D:\\media\\Sub.mkv', [])).fileMissing).toBe(false)
  })

  it('evicts least-recently-used directories beyond maxCachedDirs', async () => {
    const readdir = vi.fn(async () => ['a.mkv'])
    const scanner = createDirScanner({ readdir, maxCachedDirs: 2 })
    await scanner.scanFile('/d1/a.mkv', [])
    await scanner.scanFile('/d2/a.mkv', [])
    await scanner.scanFile('/d1/a.mkv', []) // touch d1 -> d2 is oldest
    await scanner.scanFile('/d3/a.mkv', []) // evicts d2
    expect(readdir).toHaveBeenCalledTimes(3)
    await scanner.scanFile('/d1/a.mkv', [])
    expect(readdir).toHaveBeenCalledTimes(3)
    await scanner.scanFile('/d2/a.mkv', [])
    expect(readdir).toHaveBeenCalledTimes(4)
  })

  it('bounds the default cache at DIR_CACHE_MAX_ENTRIES', async () => {
    const readdir = vi.fn(async () => ['a.mkv'])
    const scanner = createDirScanner({ readdir })
    const n = DIR_CACHE_MAX_ENTRIES + 10
    for (let i = 0; i < n; i++) await scanner.scanFile(`/d${i}/a.mkv`, [])
    await scanner.scanFile('/d0/a.mkv', [])
    expect(readdir).toHaveBeenCalledTimes(n + 1)
  })
})
