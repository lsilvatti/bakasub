import type {
  JobCreateRequest,
  JobMemoryMode,
  LooseSubtitleInfo,
  OutputMode,
  SubtitleCleanupOptions,
  SubtitleTrackInfo
} from '@shared/ipc-contract'
import { noMedia, type MediaChoice } from '@renderer/components/media/media-choice'
import type { ExternalSubtitleValue } from '@renderer/components/media/external-subtitle'
import { sourceKindOf, type SourceKind } from '@shared/file-types'
import { activeCleanup } from '@renderer/lib/cleanup'
import { soleSource } from '@renderer/lib/tracks'

export type WizardStep = 'file' | 'track' | 'preset' | 'output'

export type ExternalSubtitle = ExternalSubtitleValue

export interface WizardState {
  step: WizardStep
  file: { path: string; name: string; kind: SourceKind } | null
  trackId: number | null
  subtitle: ExternalSubtitle | null
  includeOriginal: boolean
  /** `null` = the TMDB suggestion for the work, else the default from Settings. */
  presetId: string | null
  model: string | null
  targetLang: string | null
  notes: string
  /** `null` = the last choice remembered in Settings (`output.mode`), else `mux`. Videos only. */
  outputMode: OutputMode | null
  mux: { setDefault: boolean; keepOriginalSubtitles: boolean }
  /** `skip` = "Ignore the cache" (off by default). */
  memory: JobMemoryMode
  /** `null` = the last choice remembered in Settings (`translation.cleanup`). */
  cleanup: SubtitleCleanupOptions | null
  media: MediaChoice
  /** Furthest step reached: completed steps can be revisited from the step bar. */
  furthest: number
  /** Something changed that made the later steps need another look. */
  notice: 'file-changed' | null
  /** The track step was skipped: the video has a single translatable track, chosen for the user. */
  trackAuto: boolean
}

export const initialWizard: WizardState = {
  step: 'file',
  file: null,
  trackId: null,
  subtitle: null,
  includeOriginal: false,
  presetId: null,
  model: null,
  targetLang: null,
  notes: '',
  outputMode: null,
  mux: { setDefault: true, keepOriginalSubtitles: true },
  memory: 'use',
  cleanup: null,
  media: noMedia,
  furthest: 0,
  notice: null,
  trackAuto: false
}

/** A subtitle file has no track to pick and nothing to mux. */
export const stepsFor = (kind: SourceKind | undefined): WizardStep[] =>
  kind === 'subtitle' ? ['file', 'preset', 'output'] : ['file', 'track', 'preset', 'output']

export const NOTES_MAX = 4000

export type WizardAction =
  | { type: 'file'; path: string }
  | { type: 'track'; trackId: number }
  | { type: 'subtitle'; subtitle: ExternalSubtitle | null }
  | {
      type: 'set'
      patch: Partial<
        Pick<
          WizardState,
          | 'presetId'
          | 'model'
          | 'targetLang'
          | 'notes'
          | 'outputMode'
          | 'memory'
          | 'includeOriginal'
          | 'cleanup'
        >
      >
    }
  | { type: 'mux'; patch: Partial<WizardState['mux']> }
  | { type: 'media'; patch: Partial<MediaChoice> }
  /** Jump from the step bar: any reached step whose previous steps are all valid. */
  | { type: 'go'; step: WizardStep; defaults?: Defaults }
  /**
   * `defaults`: model/language from Settings, used when the user kept them. `autoTrackId`: from the
   * file step of a video, the only translatable source (`autoTrackId` an embedded track,
   * `autoSubtitle` a loose file next to the video): it is chosen and the track step skipped.
   */
  | {
      type: 'next'
      defaults?: Defaults
      autoTrackId?: number | null
      autoSubtitle?: ExternalSubtitle | null
    }
  | { type: 'back' }
  | { type: 'reset' }

const baseName = (path: string): string => path.split(/[\\/]/).pop() ?? path

export function wizardReducer(s: WizardState, a: WizardAction): WizardState {
  const steps = stepsFor(s.file?.kind)
  const i = steps.indexOf(s.step)
  switch (a.type) {
    case 'file': {
      const kind = sourceKindOf(a.path)
      if (!kind) return s
      if (s.file?.path === a.path) return s
      // A new file invalidates the track and the media; preset, notes and output are kept.
      // Later steps must be walked again, and the user is told why.
      return {
        ...s,
        file: { path: a.path, name: baseName(a.path), kind },
        trackId: null,
        subtitle: null,
        media: noMedia,
        furthest: 0,
        notice: s.file ? 'file-changed' : null,
        trackAuto: false
      }
    }
    case 'track':
      return { ...s, trackId: a.trackId, subtitle: null }
    case 'subtitle':
      return {
        ...s,
        subtitle: a.subtitle,
        trackId: a.subtitle ? null : s.trackId,
        trackAuto: a.subtitle ? false : s.trackAuto
      }
    case 'set':
      return { ...s, ...a.patch }
    case 'mux':
      return { ...s, mux: { ...s.mux, ...a.patch } }
    case 'media':
      return { ...s, media: { ...s.media, ...a.patch } }
    case 'go':
      // Going to the track step by hand ("Change" in the summary) is picking the track.
      return canGo(s, a.step, a.defaults)
        ? { ...s, step: a.step, trackAuto: a.step === 'track' ? false : s.trackAuto }
        : s
    case 'next': {
      if (!canContinue(s, a.defaults) || i >= steps.length - 1) return s
      const auto = a.autoTrackId ?? null
      const autoLoose = a.autoSubtitle ?? null
      if (
        s.step === 'file' &&
        s.file?.kind === 'video' &&
        (!s.subtitle || s.subtitle.origin === 'folder') &&
        (auto !== null || autoLoose !== null)
      ) {
        // The track step has nothing to decide: choose the source and open the next step.
        const to = steps.indexOf('preset')
        return {
          ...s,
          trackId: autoLoose ? null : auto,
          subtitle: autoLoose,
          trackAuto: true,
          step: 'preset',
          furthest: Math.max(s.furthest, to),
          notice: null
        }
      }
      return { ...s, step: steps[i + 1], furthest: Math.max(s.furthest, i + 1), notice: null }
    }
    case 'back':
      // A skipped track step is not a place to go back to.
      if (s.step === 'preset' && s.trackAuto) return { ...s, step: 'file' }
      return i > 0 ? { ...s, step: steps[i - 1] } : s
    case 'reset':
      return initialWizard
  }
}

/** What the current step needs before "Continue". Model/language may come from the defaults. */
export interface Defaults {
  model: string | null
  targetLang: string | null
}

export function canContinue(
  s: WizardState,
  defaults: Defaults = { model: null, targetLang: null }
): boolean {
  return stepValid(s, s.step, defaults)
}

/** Whether a step's own fields are complete. */
export function stepValid(
  s: WizardState,
  step: WizardStep,
  defaults: Defaults = { model: null, targetLang: null }
): boolean {
  switch (step) {
    case 'file':
      return s.file !== null
    case 'track':
      return s.trackId !== null || s.subtitle !== null
    case 'preset':
      return (
        !!(s.model ?? defaults.model) &&
        !!(s.targetLang ?? defaults.targetLang) &&
        s.notes.length <= NOTES_MAX
      )
    case 'output':
      return true
  }
}

/**
 * Step bar navigation: back to any step, forward to a step already reached, as long as every
 * step before it is still valid (no confirmation needed when nothing changed).
 */
export function canGo(s: WizardState, target: WizardStep, defaults?: Defaults): boolean {
  const steps = stepsFor(s.file?.kind)
  const t = steps.indexOf(target)
  if (t === -1) return false
  if (t <= steps.indexOf(s.step)) return true
  return t <= s.furthest && steps.slice(0, t).every((st) => stepValid(s, st, defaults))
}

/**
 * The `jobs:create` request. `suggestedPresetId`: the TMDB suggestion, used when the user kept
 * it. Unset model/language/preset are left to the Main's defaults. `defaultMode`: the output
 * mode remembered in Settings, used when the user did not pick one. `cleanup`: the choice in
 * effect, left out by the caller when the subtitle cannot be cleaned (ASS/SSA).
 */
export function buildJobRequest(
  s: WizardState,
  suggestedPresetId?: string | null,
  defaultMode: OutputMode = 'mux',
  cleanup?: SubtitleCleanupOptions
): JobCreateRequest {
  if (!s.file) throw new Error('No file selected')
  const presetId = s.presetId ?? suggestedPresetId
  const cleaning = activeCleanup(cleanup, 'full')
  const common = {
    source: s.file.path,
    ...(presetId ? { presetId } : {}),
    ...(s.model ? { model: s.model } : {}),
    ...(s.targetLang ? { targetLang: s.targetLang } : {}),
    ...(s.notes.trim() ? { notes: s.notes.trim() } : {}),
    ...mediaRequest(s.media),
    confirmBeforeTranslate: true,
    ...(s.memory === 'skip' ? { memory: 'skip' as const } : {}),
    ...(cleaning ? { cleanup: cleaning } : {})
  }
  if (s.file.kind === 'subtitle') return { kind: 'translate', ...common }
  const outputMode = s.outputMode ?? defaultMode
  // Only a written video has mux options: the subtitle-only mode never touches the MKV.
  const muxed = outputMode !== 'subtitle'
  const options = { outputMode, ...(muxed ? { ...s.mux } : {}) }
  if (s.subtitle)
    return {
      kind: 'pipeline',
      ...common,
      subtitle: {
        path: s.subtitle.path,
        ...(s.subtitle.language ? { language: s.subtitle.language } : {}),
        ...(s.subtitle.syncRisk ? { syncRisk: s.subtitle.syncRisk } : {})
      },
      options: {
        ...options,
        ...(muxed && s.includeOriginal ? { includeSourceSubtitle: true } : {})
      }
    }
  if (s.trackId === null) throw new Error('No track selected')
  return { kind: 'pipeline', ...common, trackId: s.trackId, options }
}

/** `media` for the request: only when included; the episode only for a series with both numbers. */
function mediaRequest(
  m: MediaChoice
): Pick<Extract<JobCreateRequest, { kind: 'translate' }>, 'media'> {
  if (!m.include || !m.ref) return {}
  const episode =
    m.ref.kind === 'series' && m.season !== null && m.episode !== null
      ? { season: m.season, episode: m.episode }
      : {}
  return { media: { ref: m.ref, ...episode } }
}

export { pickTrack } from '@renderer/lib/tracks'

/**
 * The only translatable embedded track, when it is also the only source in total (a loose file
 * next to the video counts as a source). Several sources, or a loose one alone: `null`.
 */
export function soleTrack(
  tracks: readonly SubtitleTrackInfo[],
  looseSubtitles?: readonly LooseSubtitleInfo[]
): number | null {
  const sole = soleSource(tracks, looseSubtitles)
  return sole?.origin === 'embedded' ? sole.id : null
}

export { soleSource } from '@renderer/lib/tracks'

/** A loose subtitle next to the video, as the wizard's subtitle choice. */
export function looseSubtitleValue(file: LooseSubtitleInfo): ExternalSubtitleValue {
  return {
    path: file.path,
    name: file.path.split(/[\\/]/).pop() ?? file.path,
    origin: 'folder',
    ...(file.language ? { language: file.language } : {})
  }
}
