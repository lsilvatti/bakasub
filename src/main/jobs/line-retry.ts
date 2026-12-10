import type { JobResult, JobWarning } from '../../shared/ipc-contract'
import { AppError } from '../errors'
import type { LookupScope } from '../memory/scope-lookup'
import { toTranslationUnit, type Cue, type Item, type SubtitleDocument } from '../parsers'
import type { Artifacts } from './artifacts'

type Usage = NonNullable<JobResult['usage']>
type Patch = NonNullable<Artifacts['patch']>

/**
 * Retry scope: `cueIds` are sent to the LLM; all other lines carry their existing translation from
 * `base` as context only. Cue IDs are document ordinals, so source and base align by ID;
 * mismatched timestamps (replaced file) are rejected.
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
 * Returns the previous output document with scoped cues replaced by the new translation.
 * Everything else (timestamps, tags, already-translated lines, unparsed blocks) is preserved verbatim.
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
    // `applyTranslation` only swaps nodes: timestamps, prefix, and inter-cue text stay intact.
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
 * Post-retry result: preserves the full-file stats (cost, cache, estimate, cleanup) while updating
 * outputs, remaining failed lines, recomputed consistency, and cumulative `lineRetry` usage.
 */
export function lineRetryResult(patch: Patch, current: JobResult): JobResult {
  const prev = patch.previous.result
  const remaining = current.failedLines ?? []
  // Consistency suggestions were recomputed: prior dismissal does not apply to the new report.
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
 * Retry cancelled before touching the file: restores the previous result while folding any
 * already-incurred cost into `lineRetry`.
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
