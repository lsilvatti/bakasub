import type { MediaRef, MediaSearchResult } from '@shared/ipc-contract'
import type { PresetSuggestion } from '@renderer/lib/preset-suggestion'
import type { BatchRow } from './batch-rows'

/**
 * A "work" (obra): the unit of context of a batch. Its files share the TMDB media and the
 * preset (always per work: suggested from TMDB) and, when customized, the model, language and
 * notes. Settings are never per file.
 */
export interface WorkSettings {
  model: string | null
  targetLang: string | null
  notes: string
}

export interface Work {
  /** Automatic works: `tmdb:<id>` or `name:<title>` (stable); manual: `manual:<n>`. */
  id: string
  name: string
  ref: MediaRef | null
  /** Send title, genres and synopses to the AI. */
  includeMedia: boolean
  /** The user's pick; `null` = the suggestion (TMDB), else the default from Settings. */
  presetId: string | null
  /** `null` = the batch defaults. */
  custom: WorkSettings | null
  /** Created by the user ("New work"), not by the automatic grouping. */
  manual: boolean
}

export interface Grouping {
  works: Work[]
  /** file path → work id */
  of: Record<string, string>
  /** Counter for manual work ids. */
  seq: number
}

const keyOf = (r: BatchRow, tmdbKindCollision: ReadonlySet<number>): string =>
  r.match
    ? tmdbKindCollision.has(r.match.id)
      ? `tmdb:${r.match.kind}:${r.match.id}`
      : `tmdb:${r.match.id}`
    : (r.libraryGroupKey ?? `name:${r.title.trim().toLowerCase()}`)

/**
 * Groups by the TMDB match, else by the library group or parsed title; works keep the plan
 * order. Files the plan skipped (nothing to translate) belong to no work.
 */
export function autoGroup(rows: readonly BatchRow[], batchTargetLang?: string | null): Grouping {
  const kindsById = new Map<number, Set<string>>()
  for (const r of rows) {
    if (r.item.skipped || !r.match) continue
    const set = kindsById.get(r.match.id) ?? new Set<string>()
    set.add(r.match.kind)
    kindsById.set(r.match.id, set)
  }
  const collisions = new Set(
    [...kindsById.entries()].filter(([, kinds]) => kinds.size > 1).map(([id]) => id)
  )

  const works = new Map<string, Work>()
  const of: Record<string, string> = {}
  for (const r of rows) {
    if (r.item.skipped) continue
    const id = keyOf(r, collisions)
    if (!works.has(id)) {
      const customLang =
        r.libraryTargetLang &&
        batchTargetLang !== undefined &&
        r.libraryTargetLang !== batchTargetLang
          ? r.libraryTargetLang
          : null
      works.set(id, {
        id,
        name: r.title,
        ref: r.match,
        includeMedia: true,
        presetId: null,
        custom: customLang ? { model: null, targetLang: customLang, notes: '' } : null,
        manual: false
      })
    }
    of[r.item.path] = id
  }
  return { works: [...works.values()], of, seq: 0 }
}

/** Works without files disappear. */
function prune(g: Grouping): Grouping {
  const used = new Set(Object.values(g.of))
  return { ...g, works: g.works.filter((w) => used.has(w.id)) }
}

/** Moves a file to another work, or to a new one named after the file's title. */
export function moveFile(g: Grouping, row: BatchRow, to: string | 'new'): Grouping {
  if (to !== 'new') return prune({ ...g, of: { ...g.of, [row.item.path]: to } })
  const seq = g.seq + 1
  const w: Work = {
    id: `manual:${seq}`,
    name: row.title,
    ref: null,
    includeMedia: true,
    presetId: null,
    custom: null,
    manual: true
  }
  return prune({ works: [...g.works, w], of: { ...g.of, [row.item.path]: w.id }, seq })
}

/** Every file of `from` goes to `into` (whose settings win). */
export function mergeWork(g: Grouping, from: string, into: string): Grouping {
  if (from === into) return g
  const of = Object.fromEntries(Object.entries(g.of).map(([p, w]) => [p, w === from ? into : w]))
  return prune({ ...g, of })
}

export function patchWork(g: Grouping, id: string, patch: Partial<Omit<Work, 'id'>>): Grouping {
  return { ...g, works: g.works.map((w) => (w.id === id ? { ...w, ...patch } : w)) }
}

/** Indexes of the rows in work `id` (plan order). */
export const rowsOf = (g: Grouping, rows: readonly BatchRow[], id: string): number[] =>
  rows.flatMap((r, i) => (g.of[r.item.path] === id ? [i] : []))

export const workOf = (g: Grouping, r: BatchRow): Work | undefined =>
  g.works.find((w) => w.id === g.of[r.item.path])

/** The settings a work runs with. */
export const effectiveSettings = (w: Work, defaults: WorkSettings): WorkSettings =>
  w.custom ?? defaults

/** Suggested preset per work id (`null`: no TMDB match or no details yet). */
export type PresetSuggestions = Readonly<Record<string, PresetSuggestion | null | undefined>>

/** The preset a work runs with; `null` = the default from Settings (resolved by the Main). */
export const workPreset = (w: Work, suggestions: PresetSuggestions): string | null =>
  w.presetId ?? suggestions[w.id]?.presetId ?? null

/**
 * The one title every included file belongs to, when it was recognized on TMDB and its episodes
 * are all known: the batch then reads like a single file and skips the Titles step.
 */
export function singleWork(g: Grouping, rows: readonly BatchRow[]): Work | null {
  const included = rows.filter((r) => r.include)
  const ids = new Set(included.map((r) => g.of[r.item.path]))
  if (ids.size !== 1) return null
  const w = g.works.find((x) => x.id === [...ids][0])
  if (!w?.ref) return null
  const missing = included.some((r) => r.season === null || r.episode === null)
  return w.ref.kind === 'series' && missing ? null : w
}

const code = (season: number, episode: number): string =>
  `S${String(season).padStart(2, '0')}E${String(episode).padStart(2, '0')}`

/**
 * The included episodes of a series as compact codes: `S01E05`, a run as `S01E01–S01E12`, a
 * gap as separate entries (`S01E01–S01E03`, `S01E05`). Sorted by season, then episode.
 */
export function episodeRuns(rows: readonly BatchRow[]): string[] {
  const pairs = rows
    .filter((r) => r.include && r.season !== null && r.episode !== null)
    .map((r) => [r.season as number, r.episode as number] as const)
    .sort((a, b) => a[0] - b[0] || a[1] - b[1])
  const runs: string[] = []
  let start: (typeof pairs)[number] | null = null
  let prev: (typeof pairs)[number] | null = null
  const close = (): void => {
    if (!start || !prev) return
    runs.push(
      start[1] === prev[1]
        ? code(start[0], start[1])
        : `${code(start[0], start[1])}–${code(prev[0], prev[1])}`
    )
  }
  for (const p of pairs) {
    if (prev && p[0] === prev[0] && p[1] === prev[1]) continue // two files, one episode
    if (!(prev && p[0] === prev[0] && p[1] === prev[1] + 1)) {
      close()
      start = p
    }
    prev = p
  }
  close()
  return runs
}

/** A title picked from the TMDB search; a name the user typed is kept, otherwise it follows. */
export function retitle(g: Grouping, w: Work, res: MediaSearchResult, shown: string): Grouping {
  return patchWork(g, w.id, {
    ref: { provider: 'tmdb', id: res.id, kind: res.kind },
    name: w.name === shown ? res.title : w.name
  })
}
