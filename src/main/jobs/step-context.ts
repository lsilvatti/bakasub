import type { JobMemoryMode, JobProgress, JobResult, JobWarning } from '../../shared/ipc-contract'
import type { TranslateProgress, TranslateResult } from '../llm/translate-document'
import type { Ffmpeg } from '../media/ffmpeg-service'
import type { MkvToolnix } from '../media/mkvtoolnix-service'
import type { LookupScope } from '../memory/scope-lookup'
import type { InlineLexer, SubtitleDocument } from '../parsers'
import type { PreflightInput, PreflightOutput } from '../preflight/preflighter'
import type { Artifacts } from './artifacts'
import type { JobSpec, PresetSnapshot } from './job-spec'

/** Tradução de um documento, já com LLM/Job Memory/catálogo ligados (ver `translateDocument`). */
export interface SubtitleTranslator {
  translate<F>(
    input: {
      doc: SubtitleDocument<F>
      format: { lexInline: InlineLexer }
      preset: PresetSnapshot
      /** Notas do usuário / contexto de mídia (`<media>`). */
      media?: string
      /** Obra na chave do Job Memory (`mediaScope`). */
      mediaScope?: string
      /** `skip`: ignorar as traduções salvas. */
      memory?: JobMemoryMode
      targetLang: string
      sourceLang?: string
      /** Nova tentativa de algumas falas: só elas vão ao LLM. */
      scope?: LookupScope
    },
    opts: {
      signal: AbortSignal
      onProgress: (p: TranslateProgress) => void
      /** Vagas da fila que esta tradução usa (`warmupLaneShare`). Ausente = 1. */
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
  /** Legendas de MP4 (o `mkvextract` só lê Matroska). */
  readonly ffmpeg: Pick<Ffmpeg, 'ensureAvailable' | 'extractSubtitles'>
  readonly translator: SubtitleTranslator
  readonly preflight: PreflightDeps
  /** Log do job (o `jobId` vem do contexto assíncrono). */
  readonly log?: { info(message: string): void }
}

export interface StepContext {
  readonly spec: JobSpec
  /** `userData/cache/jobs/<id>/`. */
  readonly workDir: string
  /** Mutável: cada etapa grava aqui o seu artefato; o runner persiste após cada etapa. */
  readonly artifacts: Artifacts
  readonly signal: AbortSignal
  readonly deps: StepDeps
  /** Só na tradução: vagas da fila que ela pode usar (aquecimento do lote). Ausente = 1. */
  readonly laneShare?: number
  progress(p: Omit<JobProgress, 'step'>): void
  warn(warning: JobWarning): void
  /** Uso do LLM mesmo quando a etapa termina por cancelamento. */
  recordUsage(usage: NonNullable<JobResult['usage']>): void
}

export type Step = (ctx: StepContext) => Promise<void>
