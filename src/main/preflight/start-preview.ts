import type { JobCreateRequest, StartPreview } from '../../shared/ipc-contract'
import type { JobSpec } from '../jobs/job-spec'
import type { PreflightDeps } from '../jobs/step-context'
import { translationInput } from '../jobs/steps/translation-input'
import { preflightDecision } from './decision'

export interface StartPreviewDeps {
  /** O mesmo `resolveJobSpec` do `jobs:create`, para a resposta valer para o job que será criado. */
  resolve(request: JobCreateRequest): Promise<JobSpec>
  readonly preflight: PreflightDeps
  readonly log?: { warn(message: string, err?: unknown): void }
}

/**
 * Antecipa, sem criar job, se a tradução vai parar na revisão de custo (`jobs:start-preview`).
 * Só lê a origem e a Job Memory (`peek`); nada vai ao LLM e nada é gravado. `null` quando não dá
 * para saber antes (`needsReview: null`): faixa embutida de vídeo (o texto só existe após o `mkvextract`) ou falha.
 */
export class StartPreviewService {
  constructor(private readonly deps: StartPreviewDeps) {}

  async preview(request: JobCreateRequest, signal?: AbortSignal): Promise<StartPreview> {
    try {
      const spec = await this.deps.resolve(request)
      if (spec.kind === 'pipeline' ? !spec.externalSubtitle : spec.kind !== 'translate')
        return UNKNOWN
      const input = await translationInput({ spec, artifacts: {} })
      const { estimate } = await this.deps.preflight.run(
        {
          doc: input.doc,
          format: input.format,
          preset: input.preset,
          media: input.media,
          mediaScope: input.mediaScope,
          memory: input.memory,
          targetLang: input.targetLang,
          sourceLang: input.sourceLang
        },
        signal
      )
      const threshold = await this.deps.preflight.autoConfirmBelowUsd()
      return {
        needsReview: preflightDecision({ spec, estimate, threshold }) === 'needs-confirmation',
        toTranslate: estimate.lines.toTranslate
      }
    } catch (err) {
      // O job refaz tudo e mostra o erro de verdade; aqui o botão só fica com o rótulo padrão.
      this.deps.log?.warn('start preview failed; the button keeps its default label', err)
      return UNKNOWN
    }
  }
}

const UNKNOWN: StartPreview = { needsReview: null }
