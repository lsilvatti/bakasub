import { translationSummary } from './translation-summary'
import type { Artifacts } from './artifacts'

/**
 * O que um job arquivado guarda de `artifacts`: só o que o `JobDetail` mostra depois que o job saiu
 * da Fila (estimativa, cobertura, instruções enviadas à IA, amostras). As etapas de retomada
 * (`probe`, `extract`, `translate`, `validate`, `write`, `mux`) e os marcadores de retry
 * (`patch`, `replace`, `reestimate`, `preconfirmed`) apontam para o workdir, que é apagado, e as
 * chaves de repetição do lote só servem enquanto o job aguarda confirmação: tudo isso sai.
 *
 * O idioma de origem, que `translationSummary` lê da faixa extraída, é promovido para
 * `archived.sourceLang` antes de `extract` sair. Aceita artefatos ausentes ou de jobs anteriores a
 * qualquer campo (`{}` ou `null`).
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
