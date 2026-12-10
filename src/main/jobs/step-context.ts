import type { JobMemoryMode, JobProgress, JobResult, JobWarning } from '../../shared/ipc-contract'
import type { TranslateProgress, TranslateResult } from '../llm/translate-document'
import type { Ffmpeg } from '../media/ffmpeg-service'
import type { MkvToolnix } from '../media/mkvtoolnix-service'
import type { LookupScope } from '../memory/scope-lookup'
import type { InlineLexer, SubtitleDocument } from '../parsers'
import type { PreflightInput, PreflightOutput } from '../preflight/preflighter'
import type { Artifacts } from './artifacts'
import type { JobSpec, PresetSnapshot } from './job-spec'

/** Translates a document with LLM, Job Memory, and model catalog wired in (see `translateDocument`). */
export interface SubtitleTranslator {
  translate<F>(
    input: {
      doc: SubtitleDocument<F>
      format: { lexInline: InlineLexer }
      preset: PresetSnapshot
      /** User notes / media context (`<media>`). */
      media?: string
      /** Media scope key for Job Memory (`mediaScope`). */
      mediaScope?: string
      /** `skip`: ignore saved translations. */
      memory?: JobMemoryMode
      targetLang: string
      sourceLang?: string
      /** Line retry scope: only these cues are sent to the LLM. */
      scope?: LookupScope
    },
    opts: {
      signal: AbortSignal
      onProgress: (p: TranslateProgress) => void
      /** Queue lanes used by this translation (`warmupLaneShare`). Absent = 1. */
      laneShare?: number
    }
  ): Promise<TranslateResult<F>>
}

export interface PreflightDeps {
  run(input: PreflightInput, signal?: AbortSignal): Promise<PreflightOutput>
  /** Setting `preflight.autoConfirmBelowUsd`. */
  autoConfirmBelowUsd(): Promise<number>
}

export interface StepDeps {
  readonly mkv: Pick<MkvToolnix, 'probe' | 'extract' | 'mux'>
  /** MP4 subtitles (`mkvextract` only reads Matroska). */
  readonly ffmpeg: Pick<Ffmpeg, 'ensureAvailable' | 'extractSubtitles'>
  readonly translator: SubtitleTranslator
  readonly preflight: PreflightDeps
  /** Job logger (`jobId` comes from async context). */
  readonly log?: { info(message: string): void }
}

export interface StepContext {
  readonly spec: JobSpec
  /** `userData/cache/jobs/<id>/`. */
  readonly workDir: string
  /** Mutable: each step writes its artifact here; the runner persists after each step. */
  readonly artifacts: Artifacts
  readonly signal: AbortSignal
  readonly deps: StepDeps
  /** Translation only: queue lanes it may use (batch warmup). Absent = 1. */
  readonly laneShare?: number
  progress(p: Omit<JobProgress, 'step'>): void
  warn(warning: JobWarning): void
  /** LLM usage recorded even if the step terminates via cancellation. */
  recordUsage(usage: NonNullable<JobResult['usage']>): void
}

export type Step = (ctx: StepContext) => Promise<void>
