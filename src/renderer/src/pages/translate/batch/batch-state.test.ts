import { describe, expect, it } from 'vitest'
import type { BatchPlan, MediaIdentification, SubtitleTrackInfo } from '@shared/ipc-contract'
import {
  applyEdits,
  majorityTrack,
  previousOutputs,
  seedRows,
  trackChoices,
  trackEdits,
  trackSignature,
  type LibraryBatchSeed
} from './batch-rows'
import {
  batchCanGo,
  batchCleanupSupport,
  batchStepValid,
  batchSteps,
  batchWizardReducer,
  buildBatchRequest,
  groupingOf,
  initialBatchWizard,
  rowProblems
} from './batch-state'
import { autoGroup, mergeWork, moveFile, patchWork, rowsOf, singleWork } from './works'

const track = (
  id: number,
  name: string,
  format: 'ass' | 'srt' | null = 'ass'
): SubtitleTrackInfo => ({
  id,
  codecId: 'x',
  format,
  language: 'en',
  name,
  default: false,
  forced: false
})
const full = [track(2, 'Full'), track(3, 'Signs')]

const plan: BatchPlan = {
  kind: 'pipeline',
  root: '/a',
  rejected: [],
  truncated: false,
  items: [
    { path: '/a/s01.mkv', relPath: 's01.mkv', tracks: full, selected: [2] },
    // Track ids differ, same signature as the others' "Full".
    {
      path: '/a/s02.mkv',
      relPath: 's02.mkv',
      tracks: [track(5, 'Signs'), track(4, 'Full')],
      selected: [5]
    },
    {
      path: '/a/movie.mkv',
      relPath: 'movie.mkv',
      tracks: [track(2, 'English', 'srt')],
      selected: [2]
    },
    { path: '/a/nc.mkv', relPath: 'nc.mkv', tracks: [], selected: [], skipped: 'no-subtitle-track' }
  ]
}

const id = (
  title: string,
  match: { id: number; kind: 'movie' | 'series' } | null,
  ep?: number
): MediaIdentification => ({
  release: { title, ...(ep ? { season: 1, episode: ep } : {}) },
  status: match ? 'matched' : 'not-found',
  match: match
    ? { provider: 'tmdb', ...match, title: `TMDB ${title}`, genres: [], synopsis: '' }
    : null,
  episode: null
})
const ids = [
  id('Show', { id: 7, kind: 'series' }, 1),
  id('Show', { id: 7, kind: 'series' }, 2),
  id('Movie', { id: 9, kind: 'movie' }),
  id('NC', null)
]

describe('batch rows', () => {
  it('seeds from plan + identification; skipped files start out and cannot come back', () => {
    const rows = seedRows(plan, ids)
    expect(rows.map((r) => [r.include, r.trackId, r.title, r.season, r.episode])).toEqual([
      [true, 2, 'TMDB Show', 1, 1],
      [true, 5, 'TMDB Show', 1, 2],
      [true, 2, 'TMDB Movie', null, null],
      [false, null, 'NC', null, null]
    ])
    const edited = applyEdits(rows, {
      '/a/nc.mkv': { include: true },
      '/a/movie.mkv': { include: false }
    })
    expect(edited.map((r) => r.include)).toEqual([true, true, false, false])
  })

  it('tracks by signature: majority, choices and "use for all"', () => {
    const rows = seedRows(plan, ids).slice(0, 2)
    expect(majorityTrack(rows)).toBeDefined()
    expect(trackChoices(rows).map((c) => [c.track?.name, c.count])).toEqual([
      ['Full', 2],
      ['Signs', 2]
    ])
    expect(trackEdits(rows, trackSignature(track(0, 'Full')))).toEqual({
      '/a/s01.mkv': { trackId: 2 },
      '/a/s02.mkv': { trackId: 4 }
    })
  })
})

describe('works', () => {
  const rows = seedRows(plan, ids)

  it('groups by TMDB match, else by title, in plan order', () => {
    const g = autoGroup(rows)
    // The skipped file belongs to no work.
    expect(g.works.map((w) => [w.id, w.name])).toEqual([
      ['tmdb:7', 'TMDB Show'],
      ['tmdb:9', 'TMDB Movie']
    ])
    expect(rowsOf(g, rows, 'tmdb:7')).toEqual([0, 1])
  })

  it('move to a new work, merge back; empty works disappear', () => {
    let g = moveFile(autoGroup(rows), rows[1], 'new')
    expect(g.works.map((w) => w.id)).toEqual(['tmdb:7', 'tmdb:9', 'manual:1'])
    expect(g.works[2]).toMatchObject({ name: 'TMDB Show', ref: null, manual: true })
    g = mergeWork(g, 'manual:1', 'tmdb:7')
    expect(g.works.map((w) => w.id)).toEqual(['tmdb:7', 'tmdb:9'])
    g = moveFile(g, rows[2], 'tmdb:7')
    expect(g.works.map((w) => w.id)).toEqual(['tmdb:7'])
  })

  describe('a single recognized title', () => {
    const show = rows.slice(0, 2)

    it('is the one title of every included file', () => {
      expect(singleWork(autoGroup(show), show)?.id).toBe('tmdb:7')
      // The movie is left out: the show is all that remains.
      const left = applyEdits(rows, { '/a/movie.mkv': { include: false } })
      expect(singleWork(autoGroup(left), left)?.id).toBe('tmdb:7')
      expect(singleWork(autoGroup(rows), rows)).toBeNull()
    })

    it('needs a TMDB match and every episode of a series', () => {
      const unknown = seedRows({ ...plan, items: [plan.items[3]] }, [ids[3]])
      expect(singleWork(autoGroup(unknown), unknown)).toBeNull()
      const noEp = applyEdits(show, { '/a/s01.mkv': { episode: null } })
      expect(singleWork(autoGroup(noEp), noEp)).toBeNull()
      const movie = [rows[2]]
      expect(singleWork(autoGroup(movie), movie)?.id).toBe('tmdb:9')
    })

    it('has no included file: no title', () => {
      const none = applyEdits(show, {
        '/a/s01.mkv': { include: false },
        '/a/s02.mkv': { include: false }
      })
      expect(singleWork(autoGroup(none), none)).toBeNull()
    })
  })

  it('problems: odd track in its work, missing episode in a series, blocking without a track', () => {
    const r = applyEdits(rows, { '/a/s01.mkv': { episode: null } })
    expect(rowProblems(autoGroup(r), r)).toEqual([
      'no-episode',
      'odd-track',
      null,
      'no-subtitle-track'
    ])
    const none = applyEdits(rows, { '/a/movie.mkv': { trackId: null } })
    expect(rowProblems(autoGroup(none), none)[2]).toBe('no-track')
  })
})

describe('batch wizard state', () => {
  it('steps: subtitle batches have no track step; a new source resets edits but keeps options', () => {
    expect(batchSteps('translate')).toEqual(['files', 'works', 'preset', 'output'])
    expect(batchSteps('translate', true)).toEqual(['files', 'preset', 'output'])
    expect(batchSteps('pipeline', true)).toEqual(['files', 'tracks', 'preset', 'output'])
    let s = batchWizardReducer(initialBatchWizard, { type: 'options', patch: { notes: 'n' } })
    s = batchWizardReducer(s, { type: 'edit', edits: { '/a/s01.mkv': { include: false } } })
    s = batchWizardReducer(s, { type: 'go', step: 'tracks', index: 1, draw: 0.5 })
    expect(s).toMatchObject({ step: 'tracks', furthest: 1, draw: 0.5 })
    s = batchWizardReducer(s, { type: 'source', source: { type: 'files', paths: ['/x.mkv'] } })
    expect(s).toMatchObject({ step: 'files', edits: {}, grouping: null, options: { notes: 'n' } })
  })

  it('validity and navigation', () => {
    const rows = seedRows(plan, ids)
    const ctx = {
      rows,
      grouping: autoGroup(rows),
      options: initialBatchWizard.options,
      defaults: { model: 'm', targetLang: 'pt-BR' }
    }
    expect(batchStepValid('tracks', ctx)).toBe(true)
    expect(
      batchStepValid('preset', { ...ctx, defaults: { model: null, targetLang: 'pt-BR' } })
    ).toBe(false)
    const noTrack = applyEdits(rows, { '/a/movie.mkv': { trackId: null } })
    expect(batchStepValid('tracks', { ...ctx, rows: noTrack })).toBe(false)
    const s = { ...initialBatchWizard, step: 'files' as const }
    expect(batchCanGo(s, batchSteps('pipeline'), 'tracks', () => true)).toBe(true)
    expect(batchCanGo(s, batchSteps('pipeline'), 'works', () => true)).toBe(false)
  })

  it('request: works become groups with their preset; customized ones carry their settings; series episodes', () => {
    const rows = applyEdits(seedRows(plan, ids), { '/a/s02.mkv': { trackId: 4 } })
    let g = autoGroup(rows)
    g = patchWork(g, 'tmdb:9', {
      presetId: 'p2',
      custom: { model: 'x/y', targetLang: 'es', notes: ' movie notes ' }
    })
    g = patchWork(g, 'tmdb:7', { includeMedia: true })
    // The series follows its TMDB suggestion; the movie's own pick wins over its suggestion.
    const req = buildBatchRequest(
      plan,
      rows,
      g,
      { ...initialBatchWizard.options, notes: 'batch' },
      {
        'tmdb:7': { presetId: 'builtin:anime', flavor: 'anime', source: 'flavor' },
        'tmdb:9': { presetId: 'builtin:movie', flavor: 'movie', source: 'flavor' }
      }
    )
    expect(req).toEqual({
      kind: 'pipeline',
      root: '/a',
      items: [
        { path: '/a/s01.mkv', trackIds: [2], group: 0, season: 1, episode: 1 },
        { path: '/a/s02.mkv', trackIds: [4], group: 0, season: 1, episode: 2 },
        { path: '/a/movie.mkv', trackIds: [2], group: 1 }
      ],
      groups: [
        {
          name: 'TMDB Show',
          media: { provider: 'tmdb', id: 7, kind: 'series' },
          presetId: 'builtin:anime'
        },
        {
          name: 'TMDB Movie',
          media: { provider: 'tmdb', id: 9, kind: 'movie' },
          presetId: 'p2',
          model: 'x/y',
          targetLang: 'es',
          notes: 'movie notes'
        }
      ],
      notes: 'batch',
      options: { outputMode: 'mux', setDefault: true, keepOriginalSubtitles: true }
    })
    // Media context off: no media and no episode numbers.
    const off = buildBatchRequest(
      plan,
      rows,
      patchWork(g, 'tmdb:7', { includeMedia: false }),
      initialBatchWizard.options
    )
    expect(off.groups?.[0]).toEqual({ name: 'TMDB Show' })
    expect(off.items[0]).toEqual({ path: '/a/s01.mkv', trackIds: [2], group: 0 })
    expect(groupingOf({ ...initialBatchWizard, grouping: g }, rows)).toBe(g)
  })
})

describe('batch output mode', () => {
  const rows = seedRows(plan, ids)
  const g = autoGroup(rows)
  const options = (
    o: Partial<typeof initialBatchWizard.options>,
    mode?: 'mux' | 'subtitle' | 'both'
  ): unknown =>
    buildBatchRequest(plan, rows, g, { ...initialBatchWizard.options, ...o }, {}, mode).options

  it('uses the remembered mode until the user picks one', () => {
    expect(options({})).toEqual({
      outputMode: 'mux',
      setDefault: true,
      keepOriginalSubtitles: true
    })
    expect(options({}, 'subtitle')).toEqual({ outputMode: 'subtitle' })
    expect(options({ outputMode: 'both' }, 'subtitle')).toMatchObject({ outputMode: 'both' })
  })

  it('subtitle only drops the mux options', () => {
    expect(options({ outputMode: 'subtitle' })).toEqual({ outputMode: 'subtitle' })
  })

  it('subtitle files send no output options', () => {
    const sub: BatchPlan = { ...plan, kind: 'translate' }
    expect(buildBatchRequest(sub, rows, g, initialBatchWizard.options)).not.toHaveProperty(
      'options'
    )
  })

  it('ignore saved translations applies to the whole batch', () => {
    expect(initialBatchWizard.options.memory).toBe('use')
    expect(buildBatchRequest(plan, rows, g, initialBatchWizard.options)).not.toHaveProperty(
      'memory'
    )
    expect(
      buildBatchRequest(plan, rows, g, { ...initialBatchWizard.options, memory: 'skip' })
    ).toMatchObject({ memory: 'skip' })
  })
})

describe('outputs of an earlier translation', () => {
  it('a target-language suffix next to its source', () => {
    const paths = [
      '/d/[hchcsen] Gurren Lagann S01E01 v2 [BD Remux].mkv',
      '/d/[hchcsen] Gurren Lagann S01E01 v2 [BD Remux].pt-BR.mkv',
      '/d/Avatar (2026) [Remux-2160p]-FraMeSToR.pt-BR.mkv',
      '/d/ep01.en.ass',
      '/d/ep01.pt-BR.ass',
      '/d/Movie.2016.mkv',
      '/d/other/Movie.2016.pt-BR.mkv'
    ]
    expect([...previousOutputs(paths, ['pt-BR', 'es'])]).toEqual([
      '/d/[hchcsen] Gurren Lagann S01E01 v2 [BD Remux].pt-BR.mkv',
      // A subtitle source keeps its own suffix (`ep01.en` → `ep01.pt-BR`).
      '/d/ep01.pt-BR.ass'
    ])
    // Not a target language: a source subtitle, not an output.
    expect(previousOutputs(paths, ['es']).size).toBe(0)
  })

  it('start excluded, and can be included back', () => {
    const p: BatchPlan = {
      ...plan,
      items: [
        plan.items[0],
        { ...plan.items[0], path: '/a/s01.pt-BR.mkv', relPath: 's01.pt-BR.mkv' }
      ]
    }
    const rows = seedRows(p, [ids[0], ids[0]], ['pt-BR'])
    expect(rows.map((r) => [r.include, r.previousOutput])).toEqual([
      [true, false],
      [false, true]
    ])
    expect(applyEdits(rows, { '/a/s01.pt-BR.mkv': { include: true } })[1].include).toBe(true)
  })
})

describe('batch subtitle cleanup', () => {
  const rows = seedRows(plan, ids)
  const g = autoGroup(rows)
  const on = { hearingImpaired: true, keepLyrics: true, removeTags: false, removeEmoji: false }
  const only = (...paths: string[]): typeof rows =>
    rows.map((r) => ({ ...r, include: paths.includes(r.item.path) }))

  it('knows whether the included videos have subtitles that can be cleaned', () => {
    // s01 and s02 use ASS tracks, the movie an SRT one.
    expect(batchCleanupSupport('pipeline', only('/a/movie.mkv'))).toBe('full')
    expect(batchCleanupSupport('pipeline', only('/a/movie.mkv', '/a/s01.mkv'))).toBe('partial')
    expect(batchCleanupSupport('pipeline', only('/a/s01.mkv', '/a/s02.mkv'))).toBe('none')
  })

  it('reads the format of subtitle files from their names', () => {
    const files = (...paths: string[]): typeof rows =>
      paths.map((path) => ({
        ...rows[0],
        include: true,
        trackId: null,
        item: { ...rows[0].item, path, tracks: undefined }
      }))
    expect(batchCleanupSupport('translate', files('/a/1.srt', '/a/2.VTT'))).toBe('full')
    expect(batchCleanupSupport('translate', files('/a/1.srt', '/a/2.SSA'))).toBe('partial')
    expect(batchCleanupSupport('translate', files('/a/1.ass'))).toBe('none')
  })

  it('sends the remembered cleanup until the user picks one', () => {
    const picked = { ...on, hearingImpaired: false, removeTags: true }
    const req = (cleanup: typeof on | null, list = rows): ReturnType<typeof buildBatchRequest> =>
      buildBatchRequest(plan, list, g, { ...initialBatchWizard.options, cleanup }, {}, 'mux', on)
    expect(req(null).cleanup).toEqual(on)
    expect(req(picked).cleanup).toEqual(picked)
    expect(req({ ...on, hearingImpaired: false })).not.toHaveProperty('cleanup')
    expect(req(null, only('/a/s01.mkv'))).not.toHaveProperty('cleanup')
  })
})

describe('library-seeded batch rows and grouping', () => {
  it('groups 10 episodes of 2 series into 2 works with exact TMDB refs and S/E without filename parsing', () => {
    const pathsA = Array.from({ length: 5 }, (_, i) => `/media/a/0${i + 1}.mkv`)
    const pathsB = Array.from({ length: 5 }, (_, i) => `/media/b/0${i + 1}.mkv`)
    const multiPlan: BatchPlan = {
      kind: 'pipeline',
      root: null,
      rejected: [],
      truncated: false,
      items: [...pathsA, ...pathsB].map((path) => ({
        path,
        relPath: path.split('/').pop()!,
        tracks: [track(2, 'English')],
        selected: [2]
      }))
    }
    const seeds: Record<string, LibraryBatchSeed> = {}
    pathsA.forEach((p, i) => {
      seeds[p] = {
        title: 'Frieren',
        ref: { provider: 'tmdb', id: 209867, kind: 'series' },
        season: 1,
        episode: i + 1,
        targetLang: 'pt-BR',
        groupKey: 'sonarr:10'
      }
    })
    pathsB.forEach((p, i) => {
      seeds[p] = {
        title: 'Dungeon Meshi',
        ref: { provider: 'tmdb', id: 210483, kind: 'series' },
        season: 2,
        episode: i + 10,
        targetLang: 'es',
        groupKey: 'sonarr:20'
      }
    })

    const rows = seedRows(multiPlan, [], ['pt-BR'], seeds)
    expect(rows.every((r) => r.include)).toBe(true)
    const g = autoGroup(rows, 'pt-BR')
    expect(g.works).toHaveLength(2)
    expect(g.works[0]).toMatchObject({
      id: 'tmdb:209867',
      name: 'Frieren',
      ref: { provider: 'tmdb', id: 209867, kind: 'series' },
      custom: null
    })
    expect(g.works[1]).toMatchObject({
      id: 'tmdb:210483',
      name: 'Dungeon Meshi',
      ref: { provider: 'tmdb', id: 210483, kind: 'series' },
      custom: { model: null, targetLang: 'es', notes: '' }
    })
    expect(rowsOf(g, rows, 'tmdb:209867')).toHaveLength(5)
    expect(rowsOf(g, rows, 'tmdb:210483')).toHaveLength(5)
    expect(rows.slice(0, 5).map((r) => [r.season, r.episode])).toEqual([
      [1, 1],
      [1, 2],
      [1, 3],
      [1, 4],
      [1, 5]
    ])
    expect(rows.slice(5, 10).map((r) => [r.season, r.episode])).toEqual([
      [2, 10],
      [2, 11],
      [2, 12],
      [2, 13],
      [2, 14]
    ])
  })

  it('groups unmapped series via libraryGroupKey without TMDB ref', () => {
    const p: BatchPlan = {
      kind: 'pipeline',
      root: null,
      rejected: [],
      truncated: false,
      items: [
        { path: '/media/u/ep1.mkv', relPath: 'ep1.mkv', tracks: [track(1, 'En')], selected: [1] },
        { path: '/media/u/ep2.mkv', relPath: 'ep2.mkv', tracks: [track(1, 'En')], selected: [1] }
      ]
    }
    const seeds: Record<string, LibraryBatchSeed> = {
      '/media/u/ep1.mkv': {
        title: 'Unknown Show',
        ref: null,
        season: 1,
        episode: 1,
        groupKey: 'sonarr:99'
      },
      '/media/u/ep2.mkv': {
        title: 'Unknown Show',
        ref: null,
        season: 1,
        episode: 2,
        groupKey: 'sonarr:99'
      }
    }
    const rows = seedRows(p, [], [], seeds)
    const g = autoGroup(rows)
    expect(g.works).toHaveLength(1)
    expect(g.works[0]).toMatchObject({ id: 'sonarr:99', name: 'Unknown Show', ref: null })
  })
})
