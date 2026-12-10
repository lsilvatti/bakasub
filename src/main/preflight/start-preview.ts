import type { JobCreateRequest, StartPreview } from '../../shared/ipc-contract'
import type { JobSpec } from '../jobs/job-spec'
import type { PreflightDeps } from '../jobs/step-context'
import { translationInput } from '../jobs/steps/translation-input'
import { preflightDecision } from './decision'

export interface StartPreviewDeps {
  /** Same `resolveJobSpec` used by `jobs:create` so the preview matches the actual job. */
  resolve(request: JobCreateRequest): Promise<JobSpec>
  readonly preflight: PreflightDeps
  readonly log?: { warn(message: string, err?: unknown): void }
}

/**
 * Predicts whether a translation will pause for cost review (`jobs:start-preview`) without creating
 * a job, calling the LLM, or writing state. Returns `needsReview: null` for embedded video tracks
 * (text is unavailable before `mkvextract`) or on failure.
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
      // Real errors surface when the job actually runs; fall back to the default button label here.
      this.deps.log?.warn('start preview failed; the button keeps its default label', err)
      return UNKNOWN
    }
  }
}

const UNKNOWN: StartPreview = { needsReview: null }
