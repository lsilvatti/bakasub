import { describe, expect, it } from 'vitest'
import type {
  BatchPlan,
  BatchPlanItem,
  LooseSubtitleInfo,
  MediaIdentification,
  SubtitleTrackInfo
} from '@shared/ipc-contract'
import {
  applyEdits,
  hasSources,
  looseChoices,
  mergeEdit,
  seedRows,
  sourceFormat,
  trackChoices,
  trackEdits
} from './batch-rows'
import {
  batchCleanupSupport,
  batchStepValid,
  batchWizardReducer,
  buildBatchRequest,
  groupingOf,
  initialBatchWizard,
  rowProblems,
  usesLooseSubtitle
} from './batch-state'
import { autoGroup, singleWork } from './works'

const embedded = (id: number, format: 'ass' | 'srt' | null = 'ass'): SubtitleTrackInfo => ({
  id,
  codecId: 'x',
  format,
  language: 'en',
  name: 'Full',
  default: false,
  forced: false
})

const srt = (dir: string, n: number, over: Partial<LooseSubtitleInfo> = {}): LooseSubtitleInfo => ({
  path: `${dir}/s01e0${n}.en.srt`,
  format: 'srt',
  language: 'en',
  forced: false,
  sdh: false,
  bakasubOutput: false,
  ...over
})

/** A season: 1-2 embedded text, 3-4 VobSub + loose `.srt`, 5 VobSub only. */
const withEmbedded = (n: number): BatchPlanItem => ({
  path: `/a/s01e0${n}.mkv`,
  relPath: `s01e0${n}.mkv`,
  tracks: [embedded(2)],
  selected: [2]
})
const withLoose = (n: number, extra: LooseSubtitleInfo[] = []): BatchPlanItem => ({
  path: `/a/s01e0${n}.mkv`,
  relPath: `s01e0${n}.mkv`,
  tracks: [embedded(2, null)],
  selected: [],
  subtitle: { path: `/a/s01e0${n}.en.srt`, language: 'en' },
  looseSubtitles: [srt('/a', n), ...extra]
})
const vobsubOnly = (n: number): BatchPlanItem => ({
  path: `/a/s01e0${n}.mkv`,
  relPath: `s01e0${n}.mkv`,
  tracks: [embedded(2, null)],
  selected: [],
  skipped: 'no-supported-track'
})

const plan: BatchPlan = {
  kind: 'pipeline',
  root: '/a',
  rejected: [],
  truncated: false,
  items: [withEmbedded(1), withEmbedded(2), withLoose(3), withLoose(4), vobsubOnly(5)]
}

const ids: MediaIdentification[] = [1, 2, 3, 4, 5].map((ep) => ({
  release: { title: 'Show', season: 1, episode: ep },
  status: 'matched',
  match: { provider: 'tmdb', id: 7, kind: 'series', title: 'Show', genres: [], synopsis: '' },
  episode: null
}))

describe('batch with loose subtitle sources', () => {
  const rows = seedRows(plan, ids)
  const g = autoGroup(rows)

  it('seeds the source of each row: embedded track, loose subtitle, or nothing', () => {
    expect(rows.map((r) => [r.include, r.trackId, r.subtitle?.path ?? null])).toEqual([
      [true, 2, null],
      [true, 2, null],
      [true, null, '/a/s01e03.en.srt'],
      [true, null, '/a/s01e04.en.srt'],
      [false, null, null]
    ])
    expect(usesLooseSubtitle('pipeline', rows)).toBe(true)
    expect(usesLooseSubtitle('translate', rows)).toBe(false)
  })

  it('a season of embedded and VobSub + .srt episodes makes one batch with every episode', () => {
    const req = buildBatchRequest(plan, rows, g, initialBatchWizard.options)
    expect(req.groups).toHaveLength(1)
    expect(req.items).toEqual([
      { path: '/a/s01e01.mkv', trackIds: [2], group: 0, season: 1, episode: 1 },
      { path: '/a/s01e02.mkv', trackIds: [2], group: 0, season: 1, episode: 2 },
      {
        path: '/a/s01e03.mkv',
        subtitle: { path: '/a/s01e03.en.srt', language: 'en' },
        group: 0,
        season: 1,
        episode: 3
      },
      {
        path: '/a/s01e04.mkv',
        subtitle: { path: '/a/s01e04.en.srt', language: 'en' },
        group: 0,
        season: 1,
        episode: 4
      }
    ])
    // The VobSub-only episode stays out, with the reason from the plan.
    expect(rows[4].include).toBe(false)
    expect(rows[4].item.skipped).toBe('no-supported-track')
    expect(
      batchStepValid('tracks', {
        rows,
        grouping: g,
        options: initialBatchWizard.options,
        defaults: { model: 'm', targetLang: 'pt-BR' }
      })
    ).toBe(true)
  })

  it('an item never sends a track and a subtitle together', () => {
    const edited = applyEdits(rows, { '/a/s01e03.mkv': { trackId: 2 } })
    expect(edited[2]).toMatchObject({ trackId: 2, subtitle: null })
    const req = buildBatchRequest(plan, edited, g, initialBatchWizard.options)
    expect(req.items[2]).toEqual({
      path: '/a/s01e03.mkv',
      trackIds: [2],
      group: 0,
      season: 1,
      episode: 3
    })
    const back = applyEdits(edited, { '/a/s01e03.mkv': { subtitle: { path: '/a/s01e03.en.srt' } } })
    expect(back[2]).toMatchObject({ trackId: null, subtitle: { path: '/a/s01e03.en.srt' } })
  })

  it('edits keep one source per file when they pile up in the reducer', () => {
    expect(mergeEdit({ trackId: 2 }, { subtitle: { path: '/x.srt' } })).toEqual({
      subtitle: { path: '/x.srt' }
    })
    expect(mergeEdit({ subtitle: { path: '/x.srt' }, include: false }, { trackId: 2 })).toEqual({
      trackId: 2,
      include: false
    })
    const s = batchWizardReducer(
      batchWizardReducer(initialBatchWizard, {
        type: 'edit',
        edits: { '/a/s01e03.mkv': { subtitle: { path: '/a/s01e03.en.srt' } } }
      }),
      { type: 'edit', edits: { '/a/s01e03.mkv': { trackId: 2 } } }
    )
    expect(s.edits['/a/s01e03.mkv']).toEqual({ trackId: 2 })
  })

  it('a loose source in a mixed season is not flagged as a different track', () => {
    expect(rowProblems(g, rows).slice(0, 4)).toEqual([null, null, null, null])
  })

  it('a loose subtitle in another language than the other loose ones is flagged', () => {
    const odd = withLoose(6)
    odd.subtitle = { path: '/a/s01e06.pt.srt', language: 'pt' }
    odd.looseSubtitles = [srt('/a', 6, { path: '/a/s01e06.pt.srt', language: 'pt' })]
    const p: BatchPlan = { ...plan, items: [withLoose(3), withLoose(4), withLoose(5), odd] }
    const r = seedRows(p, [
      ids[2],
      ids[3],
      ids[4],
      { ...ids[0], release: { title: 'Show', season: 1, episode: 6 } }
    ])
    expect(rowProblems(autoGroup(r), r)).toEqual([null, null, null, 'odd-track'])
  })

  it('offers loose subtitles in the whole-title choice and picks them in every episode that has one', () => {
    const choices = trackChoices(rows.slice(0, 4))
    expect(choices.map((c) => [c.track ? 'track' : 'loose', c.count])).toEqual([
      ['track', 2],
      ['loose', 2]
    ])
    const loose = choices.find((c) => c.loose)!
    // The same loose kind (language + format) is found in each episode, whatever the file name.
    expect(trackEdits(rows.slice(2, 4), loose.signature)).toEqual({
      '/a/s01e03.mkv': { subtitle: { path: '/a/s01e03.en.srt', language: 'en' } },
      '/a/s01e04.mkv': { subtitle: { path: '/a/s01e04.en.srt', language: 'en' } }
    })
    // Rows that only have the embedded track are not touched when the loose one is picked.
    expect(Object.keys(trackEdits(rows, loose.signature))).toEqual([
      '/a/s01e03.mkv',
      '/a/s01e04.mkv'
    ])
  })

  it('earlier BakaSub outputs are not offered as a source', () => {
    const item = withLoose(3, [srt('/a', 3, { path: '/a/s01e03.pt-br.srt', bakasubOutput: true })])
    expect(looseChoices(item).map((l) => l.path)).toEqual(['/a/s01e03.en.srt'])
    expect(
      hasSources({
        ...vobsubOnly(5),
        tracks: [],
        looseSubtitles: [srt('/a', 5, { bakasubOutput: true })]
      })
    ).toBe(false)
  })

  it('the output format and cleanup follow the loose file', () => {
    expect(sourceFormat(rows[0])).toBe('ass')
    expect(sourceFormat(rows[2])).toBe('srt')
    expect(batchCleanupSupport('pipeline', rows.slice(2, 4))).not.toBe('none')
  })

  it('"add the original" goes only with a loose source, and not when only the subtitle is written', () => {
    const o = { ...initialBatchWizard.options, includeOriginal: true }
    expect(buildBatchRequest(plan, rows, g, o).options).toMatchObject({
      includeSourceSubtitle: true
    })
    // Off by default.
    expect(buildBatchRequest(plan, rows, g, initialBatchWizard.options).options).not.toHaveProperty(
      'includeSourceSubtitle'
    )
    // Nothing loose in the batch: the choice is not sent.
    const embeddedOnly = rows.slice(0, 2)
    expect(buildBatchRequest(plan, embeddedOnly, g, o).options).not.toHaveProperty(
      'includeSourceSubtitle'
    )
    expect(buildBatchRequest(plan, rows, g, { ...o, outputMode: 'subtitle' }).options).toEqual({
      outputMode: 'subtitle'
    })
  })

  it('stays one title with every episode when the included rows are one series', () => {
    const grouping = groupingOf(initialBatchWizard, rows)
    expect(singleWork(grouping, rows)).not.toBeNull()
  })
})
