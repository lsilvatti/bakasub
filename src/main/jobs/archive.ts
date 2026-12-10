import { translationSummary } from './translation-summary'
import type { Artifacts } from './artifacts'

/**
 * Prunes `artifacts` for an archived job, keeping only what `JobDetail` displays after leaving the
 * Queue (estimate, coverage, prompt summary, sample lines). Resume step outputs (`probe`,
 * `extract`, `translate`, `validate`, `write`, `mux`), retry markers (`patch`, `replace`,
 * `reestimate`, `preconfirmed`), and batch repeat keys are dropped since the workdir is deleted.
 *
 * Promotes `sourceLang` (otherwise read from `extract`) into `archived.sourceLang` before dropping
 * `extract`. Tolerates missing or legacy artifacts (`{}` or `null`).
 */
export function archivedArtifacts(spec: unknown, raw: unknown): Artifacts {
  const a = (raw ?? {}) as Artifacts
  const kept: Artifacts = {}
  if (a.preflight) {
    kept.preflight = { ...a.preflight }
    delete kept.preflight.repeats
  }
  const sourceLang = translationSummary(spec, a)?.sourceLang
  if (sourceLang) kept.archived = { sourceLang }
  return kept
}
