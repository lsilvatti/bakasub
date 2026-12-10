import type {
  BatchCreateRequest,
  BatchGroup,
  BatchKind,
  BatchPlan,
  BatchSource,
  JobMemoryMode,
  OutputMode,
  SubtitleCleanupOptions
} from '@shared/ipc-contract'
import {
  activeCleanup,
  cleanupSupport,
  formatOfPath,
  type CleanupSupport
} from '@renderer/lib/cleanup'
import { NOTES_MAX } from '../wizard-state'
import {
  BLOCKING,
  majorityTrack,
  mergeEdit,
  rowProblem,
  sourceFormat,
  type BatchRow,
  type LibraryBatchSeed,
  type RowEdit,
  type RowProblem
} from './batch-rows'
import {
  autoGroup,
  effectiveSettings,
  rowsOf,
  workOf,
  workPreset,
  type Grouping,
  type PresetSuggestions,
  type WorkSettings
} from './works'

/** Translate flow only: videos → `pipeline`, subtitle files → `translate`. */
export type BatchFlavor = Extract<BatchKind, 'pipeline' | 'translate'>

export type BatchStep = 'files' | 'tracks' | 'works' | 'preset' | 'output'

/** `skipWorks`: a single recognized title needs no Titles step (see `singleWork`). */
export const batchSteps = (flavor: BatchFlavor | null, skipWorks = false): BatchStep[] =>
  (flavor === 'translate'
    ? (['files', 'works', 'preset', 'output'] as const)
    : (['files', 'tracks', 'works', 'preset', 'output'] as const)
  ).filter((s) => !(skipWorks && s === 'works'))

export interface BatchOptions extends WorkSettings {
  /** `null` = the last choice remembered in Settings, else `mux`. Videos only. */
  outputMode: OutputMode | null
  mux: { setDefault: boolean; keepOriginalSubtitles: boolean }
  /** Also add the source subtitle to the MKV, for the items translated from a loose file. */
  includeOriginal: boolean
  /** `skip` = "Ignore the cache" for every job of the batch. */
  memory: JobMemoryMode
  /** `null` = the last choice remembered in Settings. One choice for every job of the batch. */
  cleanup: SubtitleCleanupOptions | null
}

export interface BatchWizardState {
  step: BatchStep
  furthest: number
  source: BatchSource | null
  /** User pick when the folder has videos and subtitle files; `null` = the first available. */
  flavor: BatchFlavor | null
  edits: Record<string, RowEdit>
  /** `null` = automatic grouping (follows the identification). */
  grouping: Grouping | null
  options: BatchOptions
  /** Random number drawn on every step change: picks the backdrop. */
  draw: number
  /** Metadata seeded from Sonarr/Radarr (keyed by file path; skips filename parsing). */
  librarySeeds: Record<string, LibraryBatchSeed> | null
}

export const initialBatchWizard: BatchWizardState = {
  step: 'files',
  furthest: 0,
  source: null,
  flavor: null,
  edits: {},
  grouping: null,
  options: {
    model: null,
    targetLang: null,
    notes: '',
    outputMode: null,
    mux: { setDefault: true, keepOriginalSubtitles: true },
    includeOriginal: false,
    memory: 'use',
    cleanup: null
  },
  draw: 0,
  librarySeeds: null
}

export type BatchWizardAction =
  | { type: 'source'; source: BatchSource }
  | { type: 'flavor'; flavor: BatchFlavor }
  | { type: 'edit'; edits: Record<string, RowEdit> }
  | { type: 'grouping'; grouping: Grouping | null }
  | { type: 'options'; patch: Partial<BatchOptions> }
  /** `index`: of `step` in the current steps; `draw`: a random number (the reducer stays pure). */
  | { type: 'go'; step: BatchStep; index: number; draw: number }
  | { type: 'reset' }

export function batchWizardReducer(s: BatchWizardState, a: BatchWizardAction): BatchWizardState {
  switch (a.type) {
    case 'source':
      // Another set of files: the edits and works no longer apply; the options stay.
      return { ...initialBatchWizard, source: a.source, options: s.options, draw: s.draw }
    case 'flavor':
      return a.flavor === s.flavor
        ? s
        : { ...s, flavor: a.flavor, edits: {}, grouping: null, furthest: 0 }
    case 'edit': {
      const edits = { ...s.edits }
      for (const [path, e] of Object.entries(a.edits)) edits[path] = mergeEdit(edits[path], e)
      return { ...s, edits }
    }
    case 'grouping':
      return { ...s, grouping: a.grouping }
    case 'options':
      return { ...s, options: { ...s.options, ...a.patch } }
    case 'go':
      if (a.step === s.step) return s
      return { ...s, step: a.step, furthest: Math.max(s.furthest, a.index), draw: a.draw }
    case 'reset':
      return initialBatchWizard
  }
}

/** The grouping in effect: the user's, or the automatic one for these rows. */
export const groupingOf = (
  s: BatchWizardState,
  rows: readonly BatchRow[],
  defaultTargetLang: string | null = null
): Grouping => s.grouping ?? autoGroup(rows, s.options.targetLang ?? defaultTargetLang)

export const defaultSettings = (o: BatchOptions): WorkSettings => ({
  model: o.model,
  targetLang: o.targetLang,
  notes: o.notes
})

/**
 * Problem of every row, with its work's majority source and media kind. Embedded tracks are
 * compared with embedded tracks and loose subtitles with loose ones: a season that mixes both
 * (some episodes from the release, some from a `.srt`) is expected, not "different".
 */
export function rowProblems(g: Grouping, rows: readonly BatchRow[]): (RowProblem | null)[] {
  const majority = new Map<string, string | undefined>()
  const key = (workId: string, loose: boolean): string => `${workId}:${loose ? 'loose' : 'track'}`
  for (const w of g.works) {
    const included = rowsOf(g, rows, w.id)
      .map((i) => rows[i])
      .filter((r) => r.include)
    majority.set(key(w.id, false), majorityTrack(included.filter((r) => !r.subtitle)))
    majority.set(key(w.id, true), majorityTrack(included.filter((r) => r.subtitle)))
  }
  return rows.map((r) => {
    const w = workOf(g, r)
    return rowProblem(r, {
      majority: w ? majority.get(key(w.id, !!r.subtitle)) : undefined,
      series: w?.ref?.kind === 'series'
    })
  })
}

/** Defaults from Settings, used when the batch keeps them. */
export interface SettingsDefaults {
  model: string | null
  targetLang: string | null
}

/** Whether a step's own fields are complete. */
export function batchStepValid(
  step: BatchStep,
  ctx: {
    rows: readonly BatchRow[] | null
    grouping: Grouping
    options: BatchOptions
    defaults: SettingsDefaults
  }
): boolean {
  const rows = ctx.rows
  switch (step) {
    case 'files':
      return !!rows && rows.some((r) => r.include)
    case 'tracks':
      return !!rows && !rowProblems(ctx.grouping, rows).some((p) => p !== null && BLOCKING.has(p))
    case 'works':
      return true
    case 'preset': {
      const used = ctx.grouping.works.filter((w) =>
        rowsOf(ctx.grouping, rows ?? [], w.id).some((i) => rows![i].include)
      )
      const sets = [
        defaultSettings(ctx.options),
        ...used.flatMap((w) => (w.custom ? [w.custom] : []))
      ]
      return sets.every(
        (x) =>
          !!(x.model ?? ctx.defaults.model) &&
          !!(x.targetLang ?? ctx.defaults.targetLang) &&
          x.notes.length <= NOTES_MAX
      )
    }
    case 'output':
      return true
  }
}

/** Back to any step; forward to a reached one while every step before it is valid. */
export function batchCanGo(
  s: BatchWizardState,
  steps: readonly BatchStep[],
  target: BatchStep,
  valid: (step: BatchStep) => boolean
): boolean {
  const t = steps.indexOf(target)
  if (t === -1) return false
  if (t <= steps.indexOf(s.step)) return true
  return t <= s.furthest + 1 && steps.slice(0, t).every(valid)
}

/** Whether the cleanup reaches the included files: by track format (videos) or extension. */
export const batchCleanupSupport = (kind: BatchKind, rows: readonly BatchRow[]): CleanupSupport =>
  cleanupSupport(
    rows
      .filter((r) => r.include)
      .map((r) => (kind === 'pipeline' ? sourceFormat(r) : formatOfPath(r.item.path)))
  )

const trimmed = (notes: string): string | undefined => notes.trim() || undefined

/**
 * The `batches:create` request: included files in plan order, each pointing at its work.
 * Unset defaults are left to the Main (Settings); a customized work sends all its settings. The
 * preset is always the work's (the user's pick or the TMDB suggestion).
 */
export function buildBatchRequest(
  plan: BatchPlan,
  rows: readonly BatchRow[],
  g: Grouping,
  o: BatchOptions,
  suggestions: PresetSuggestions = {},
  defaultMode: OutputMode = 'mux',
  defaultCleanup?: SubtitleCleanupOptions
): BatchCreateRequest {
  const cleanup = activeCleanup(o.cleanup ?? defaultCleanup, batchCleanupSupport(plan.kind, rows))
  const included = rows.filter((r) => r.include)
  const used = g.works.filter((w) => included.some((r) => g.of[r.item.path] === w.id))
  const index = new Map(used.map((w, i) => [w.id, i]))
  const groups: BatchGroup[] = used.map((w) => {
    const s = w.custom ? effectiveSettings(w, defaultSettings(o)) : null
    const presetId = workPreset(w, suggestions)
    return {
      name: w.name.trim() || undefined,
      ...(w.ref && w.includeMedia ? { media: w.ref } : {}),
      ...(presetId ? { presetId } : {}),
      ...(s?.model ? { model: s.model } : {}),
      ...(s?.targetLang ? { targetLang: s.targetLang } : {}),
      ...(s ? { notes: s.notes.trim() } : {})
    }
  })
  const notes = trimmed(o.notes)
  return {
    kind: plan.kind,
    root: plan.root,
    items: included.map((r) => {
      const w = workOf(g, r)!
      const episode =
        w.ref?.kind === 'series' && w.includeMedia && r.season !== null && r.episode !== null
          ? { season: r.season, episode: r.episode }
          : {}
      return {
        path: r.item.path,
        ...(plan.kind === 'pipeline'
          ? r.subtitle
            ? { subtitle: r.subtitle }
            : r.trackId !== null
              ? { trackIds: [r.trackId] }
              : {}
          : {}),
        group: index.get(w.id)!,
        ...episode
      }
    }),
    groups,
    ...(o.model ? { model: o.model } : {}),
    ...(o.targetLang ? { targetLang: o.targetLang } : {}),
    ...(notes ? { notes } : {}),
    ...writeOptions(plan.kind, o, defaultMode, usesLooseSubtitle(plan.kind, included)),
    ...(o.memory === 'skip' ? { memory: 'skip' as const } : {}),
    ...(cleanup ? { cleanup } : {})
  }
}

/** Some included video is translated from a loose subtitle file (so "add the original" applies). */
export const usesLooseSubtitle = (kind: BatchKind, rows: readonly BatchRow[]): boolean =>
  kind === 'pipeline' && rows.some((r) => r.include && r.subtitle !== null)

/**
 * `options` of the request: the output mode and mux options (videos only). "Add the original"
 * goes only when an item has a loose source and the video is written; the Main ignores it for
 * items translated from an embedded track.
 */
function writeOptions(
  kind: BatchKind,
  o: BatchOptions,
  defaultMode: OutputMode,
  loose: boolean
): Pick<BatchCreateRequest, 'options'> {
  if (kind !== 'pipeline') return {}
  const outputMode = o.outputMode ?? defaultMode
  if (outputMode === 'subtitle') return { options: { outputMode } }
  return {
    options: {
      outputMode,
      ...o.mux,
      ...(loose && o.includeOriginal ? { includeSourceSubtitle: true } : {})
    }
  }
}
