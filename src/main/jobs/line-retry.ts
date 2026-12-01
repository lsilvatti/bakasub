import type { JobResult, JobWarning } from '../../shared/ipc-contract'
import { AppError } from '../errors'
import type { LookupScope } from '../memory/scope-lookup'
import { toTranslationUnit, type Cue, type Item, type SubtitleDocument } from '../parsers'
import type { Artifacts } from './artifacts'

type Usage = NonNullable<JobResult['usage']>
type Patch = NonNullable<Artifacts['patch']>

/**
 * Escopo da nova tentativa: `cueIds` vão ao LLM; as outras falas levam a tradução que já está no
 * arquivo gerado (`base`), só como contexto. O id de um cue é o ordinal dele no documento, então
 * origem e arquivo gerado se alinham por id; tempos diferentes (arquivo trocado) = recusa.
 */
export function lineRetryScope(
  source: SubtitleDocument<unknown>,
  base: SubtitleDocument<unknown>,
  cueIds: readonly number[]
): LookupScope {
  const from = cuesById(source)
  const to = cuesById(base)
  const aligned =
    from.size === to.size &&
    [...from].every(([id, c]) => {
      const b = to.get(id)
      return !!b && b.start.ms === c.start.ms && b.end.ms === c.end.ms
    })
  if (!aligned)
    throw new AppError(
      'JOB_INVALID_STATE',
      'The translated subtitle no longer matches the source: translate the file again'
    )
  const scope = new Set(cueIds)
  const pinned = new Map<number, string>()
  for (const [id, cue] of to) {
    if (scope.has(id)) continue
    const unit = toTranslationUnit(cue)
    if (unit) pinned.set(id, unit.payload)
  }
  return { cueIds: scope, pinned }
}

/**
 * O arquivo gerado de antes com os cues do escopo trocados pelos da nova tradução. Tudo o mais
 * (tempos, tags, falas traduzidas, blocos não parseados) sai exatamente como estava.
 */
export function mergeRetriedLines(
  base: SubtitleDocument<unknown>,
  translated: SubtitleDocument<unknown>,
  cueIds: ReadonlySet<number>
): SubtitleDocument<unknown> {
  const fresh = cuesById(translated)
  const items = base.items.map((item): Item<unknown> => {
    if (item.kind !== 'cue' || !cueIds.has(item.id)) return item
    const next = fresh.get(item.id)
    // `applyTranslation` só troca os nós: tempos, prefixo e o texto entre cues são os de antes.
    return next ? { ...item, nodes: next.nodes } : item
  })
  return { ...base, items }
}

function cuesById(doc: SubtitleDocument<unknown>): Map<number, Cue<unknown>> {
  return new Map(doc.items.flatMap((i) => (i.kind === 'cue' ? [[i.id, i] as const] : [])))
}

export function addUsage(a: Usage | undefined, b: Usage | undefined): Usage | undefined {
  if (!a) return b
  if (!b) return a
  return {
    requests: a.requests + b.requests,
    promptTokens: a.promptTokens + b.promptTokens,
    completionTokens: a.completionTokens + b.completionTokens,
    cachedTokens: a.cachedTokens + b.cachedTokens,
    cost: a.cost + b.cost,
    costIncomplete: a.costIncomplete || b.costIncomplete
  }
}

/**
 * Resultado depois da nova tentativa: o do arquivo (custo, cache, estimativa e limpeza da tradução
 * inteira) com as saídas, as falas que ainda ficaram no original, a consistência recalculada e a
 * tentativa (`lineRetry`, custo somado de todas).
 */
export function lineRetryResult(patch: Patch, current: JobResult): JobResult {
  const prev = patch.previous.result
  const remaining = current.failedLines ?? []
  // Sugestões de termos recalculadas: a dispensa de antes não vale para o relatório novo.
  const kept: JobResult = { ...prev }
  delete kept.consistencyDismissed
  return {
    ...kept,
    outputs: current.outputs.length ? current.outputs : prev.outputs,
    ...(current.subtitle ? { subtitle: current.subtitle } : {}),
    warnings: uniqueWarnings([...prev.warnings, ...current.warnings]),
    failedLines: remaining,
    ...(current.consistency ? { consistency: current.consistency } : {}),
    lineRetry: {
      lines: patch.cueIds.length,
      translated: patch.cueIds.length - remaining.length,
      ...withUsage(addUsage(prev.lineRetry?.usage, current.usage))
    }
  }
}

/**
 * Nova tentativa cancelada antes de mexer no arquivo: o job volta ao resultado de antes; o que já
 * foi pago entra no custo das tentativas.
 */
export function cancelledLineRetryResult(patch: Patch, spent: Usage | undefined): JobResult {
  const prev = patch.previous.result
  if (!spent || spent.requests === 0) return prev
  return {
    ...prev,
    lineRetry: {
      lines: prev.lineRetry?.lines ?? patch.cueIds.length,
      translated: prev.lineRetry?.translated ?? 0,
      ...withUsage(addUsage(prev.lineRetry?.usage, spent))
    }
  }
}

const withUsage = (usage: Usage | undefined): { usage?: Usage } => (usage ? { usage } : {})

function uniqueWarnings(all: readonly (JobWarning | string)[]): (JobWarning | string)[] {
  const seen = new Set<string>()
  return all.filter((w) => {
    const key = JSON.stringify(w)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}
