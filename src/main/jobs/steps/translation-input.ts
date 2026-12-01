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
  /** Bloco `<media>`: detalhes do TMDB congelados no job + notas do usuário. */
  readonly media?: string
  /** De onde veio o `<media>` (e por que o TMDB pedido ficou de fora), para o resumo do prompt. */
  readonly mediaSources: PromptSummary['media']
  /** Obra (TMDB) congelada no job, para a chave do Job Memory; `''` sem obra. */
  readonly mediaScope: string
  /** `skip`: ignorar as traduções salvas (tudo vai ao LLM; as novas sobrescrevem). */
  readonly memory: JobMemoryMode
  readonly targetLang: string
  readonly sourceLang?: string
  /** O que a limpeza do job fez em `doc`; ausente = job sem limpeza. */
  readonly cleanup?: SubtitleCleanupReport
  /** Correções do reparo que só a limpeza provoca (a renumeração do SRT): não viram aviso. */
  readonly cleanupFixes?: ReadonlySet<string>
  /**
   * Nova tentativa das falas que ficaram no original (`artifacts.patch`): o arquivo gerado de
   * antes (`base`) e o escopo (só estas falas vão ao LLM).
   */
  readonly retry?: { readonly base: SubtitleDocument<unknown>; readonly scope: LookupScope }
}

/**
 * O documento a traduzir: o arquivo de origem (`translate`) ou a faixa extraída (`pipeline`), já
 * com a limpeza do job, feita só em memória. Compartilhado por `preflight` e `translate`, para a
 * estimativa valer exatamente para o que será enviado.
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

/** Falha antes de qualquer estimativa, envio ou gravação quando a limpeza não deixaria fala. */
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
