import { basename } from 'node:path'
import type {
  JobMemoryMode,
  PromptSummary,
  SubtitleCleanupOptions,
  SubtitleCleanupReport
} from '../../../shared/ipc-contract'
import { AppError } from '../../errors'
import { buildMediaContext } from '../../media-context/media-block'
import { mediaScope } from '../../memory/memory-key'
import type { LookupScope } from '../../memory/scope-lookup'
import { cleanDocument, type SubtitleDocument, type SubtitleFormat } from '../../parsers'
import type { PresetSnapshot } from '../job-spec'
import { lineRetryScope } from '../line-retry'
import type { StepContext } from '../step-context'
import { formatFromPath, readSubtitle, type TextFormatId } from './subtitle-io'

export interface TranslationInput {
  readonly doc: SubtitleDocument<unknown>
  readonly format: SubtitleFormat<unknown>
  readonly formatId: TextFormatId
  readonly preset: PresetSnapshot
  /** `<media>` block: frozen TMDB details + user notes. */
  readonly media?: string
  /** Provenance of `<media>` (and why requested TMDB details were omitted), for the prompt summary. */
  readonly mediaSources: PromptSummary['media']
  /** Frozen TMDB work identifier for the Job Memory key; `''` when unset. */
  readonly mediaScope: string
  /** `skip`: ignore saved translations (send everything to the LLM; new translations overwrite). */
  readonly memory: JobMemoryMode
  readonly targetLang: string
  readonly sourceLang?: string
  /** Cleanup report applied to `doc`; absent when cleanup is disabled. */
  readonly cleanup?: SubtitleCleanupReport
  /** Repair codes introduced solely by cleanup (e.g., SRT renumbering): suppressed from warnings. */
  readonly cleanupFixes?: ReadonlySet<string>
  /**
   * Retry of lines left untranslated (`artifacts.patch`): previous output (`base`) and scope
   * (only these cues are sent to the LLM).
   */
  readonly retry?: { readonly base: SubtitleDocument<unknown>; readonly scope: LookupScope }
}

/**
 * Builds the document to translate: source file (`translate`) or extracted track (`pipeline`),
 * with job cleanup applied in memory. Shared by `preflight` and `translate` so estimates match
 * what is actually sent.
 */
export async function translationInput(
  ctx: Pick<StepContext, 'spec' | 'artifacts'>
): Promise<TranslationInput> {
  const { spec } = ctx
  if (spec.kind !== 'translate' && spec.kind !== 'pipeline')
    throw new AppError('INVALID_INPUT', `translation step in a ${spec.kind} job`)
  let path: string
  let formatId: TextFormatId
  let sourceLang = spec.sourceLang
  if (spec.kind === 'translate') {
    path = spec.source
    formatId = formatFromPath(spec.source)
  } else if (spec.externalSubtitle) {
    path = spec.externalSubtitle.path
    formatId = spec.externalSubtitle.format
  } else {
    const f = ctx.artifacts.extract?.files.find((x) => x.trackId === spec.trackId)
    if (!f) throw new AppError('INVALID_INPUT', 'Extracted track is missing')
    path = f.path
    formatId = f.format
    sourceLang ??= f.language
  }
  const read = await readSubtitle(path, formatId)
  const { format } = read
  const cleaned = applyCleanup(read.doc, format, spec.cleanup, path)
  const patch = ctx.artifacts.patch
  const retry = patch
    ? await (async () => {
        const base = (await readSubtitle(patch.base.path, patch.base.format)).doc
        return { base, scope: lineRetryScope(cleaned.doc, base, patch.cueIds) }
      })()
    : undefined
  return {
    ...cleaned,
    ...(retry ? { retry } : {}),
    format,
    formatId,
    preset: spec.preset,
    ...withMedia(buildMediaContext(spec.media, spec.notes)),
    mediaSources: {
      tmdb: !!spec.media,
      episode: !!spec.media?.episode,
      notes: !!spec.notes?.trim(),
      ...(spec.mediaUnavailable ? { unavailable: spec.mediaUnavailable } : {})
    },
    mediaScope: mediaScope(spec.media?.details),
    memory: spec.memory === 'skip' ? 'skip' : 'use',
    targetLang: spec.targetLang,
    ...(sourceLang ? { sourceLang } : {})
  }
}

const withMedia = (media: string | undefined): { media?: string } => (media ? { media } : {})

/** Fails before any estimation, LLM call, or write if cleanup would leave zero cues. */
function applyCleanup(
  doc: SubtitleDocument<unknown>,
  format: SubtitleFormat<unknown>,
  options: SubtitleCleanupOptions | undefined,
  path: string
): Pick<TranslationInput, 'doc' | 'cleanup' | 'cleanupFixes'> {
  if (!options) return { doc }
  const { doc: cleaned, report } = cleanDocument(doc, options)
  if (report.removedCues > 0 && !cleaned.items.some((i) => i.kind === 'cue'))
    throw new AppError('CLEANUP_REMOVED_ALL', `${basename(path)}: cleanup would remove every line`)
  return { doc: cleaned, cleanup: report, cleanupFixes: fixesAddedBy(doc, cleaned, format) }
}

function fixesAddedBy(
  before: SubtitleDocument<unknown>,
  after: SubtitleDocument<unknown>,
  format: SubtitleFormat<unknown>
): ReadonlySet<string> {
  if (after === before) return new Set()
  const codes = (doc: SubtitleDocument<unknown>): string[] =>
    format.serializeRepaired(doc).applied.map((a) => a.code)
  const own = new Set(codes(before))
  return new Set(codes(after).filter((c) => !own.has(c)))
}
