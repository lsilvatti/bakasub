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
  matchesTargetLanguage
} from './arr-subtitles'

const tempDirs: string[] = []

afterEach(() => {
  while (tempDirs.length > 0) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true })
  }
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

  it('applies Bazarr equivalences one way: a `from` subtitle counts for a `to` target', () => {
    const ptPtToPtBr = [{ from: 'pt-PT', to: 'pt-BR' }]
    expect(matchesTargetLanguage('pt-PT', 'pt-BR')).toBe(false)
    expect(matchesTargetLanguage('pt-PT', 'pt-BR', ptPtToPtBr)).toBe(true)
    // The reverse direction is not implied.
    expect(matchesTargetLanguage('pt-BR', 'pt-PT', ptPtToPtBr)).toBe(false)
    expect(matchesTargetLanguage('pt-BR', 'pt-PT', [{ from: 'pt-BR', to: 'pt-PT' }])).toBe(true)
    // A region-less `from` (Bazarr's `por`) matches any region of that language; `to` must match the target.
    expect(matchesTargetLanguage('pt-PT', 'pt-BR', [{ from: 'pt', to: 'pt-BR' }])).toBe(true)
    expect(matchesTargetLanguage('pt-PT', 'pt-PT', [{ from: 'pt', to: 'pt-BR' }])).toBe(true)
    expect(matchesTargetLanguage('en', 'pt-BR', ptPtToPtBr)).toBe(false)
    // Not transitive: pt-PT -> pt-BR and pt-BR -> es do not make pt-PT satisfy es.
    expect(
      matchesTargetLanguage('pt-PT', 'es', [
        { from: 'pt-PT', to: 'pt-BR' },
        { from: 'pt-BR', to: 'es' }
      ])
    ).toBe(false)
  })

  it('keeps forced subtitles out of coverage even when an equivalence matches', () => {
    const forced: LibrarySubtitle[] = [
      { source: 'embedded', language: 'pt-PT', forced: true, sdh: false }
    ]
    expect(isCoveredBySubtitles(forced, 'pt-BR', [{ from: 'pt-PT', to: 'pt-BR' }])).toBe(false)
    const plain: LibrarySubtitle[] = [
      { source: 'embedded', language: 'pt-PT', forced: false, sdh: false }
    ]
    expect(isCoveredBySubtitles(plain, 'pt-BR')).toBe(false)
    expect(isCoveredBySubtitles(plain, 'pt-BR', [{ from: 'pt-PT', to: 'pt-BR' }])).toBe(true)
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
