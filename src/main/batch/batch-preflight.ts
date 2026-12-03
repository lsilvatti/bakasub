import type { Batch, PreflightEstimate, Range } from '../../shared/ipc-contract'
import type { RepeatKeys } from '../jobs/artifacts'

export interface BatchEstimateItem {
  readonly estimate: PreflightEstimate
  /** Ausente = o arquivo é cobrado por inteiro (`memory: 'skip'`, job antigo, nova tentativa). */
  readonly repeats?: RepeatKeys
}

/**
 * Total do lote. Os arquivos de um mesmo grupo de cache (`cacheGroupKey`) traduzem um depois do
 * outro (aquecimento, `jobs/warmup.ts`): uma fala que vai à IA em mais de um deles sai do cache a
 * partir do segundo. Cada chave (grupo + context hash) entra no total uma vez; nos arquivos em que
 * ela se repete, a fala conta em `repeated`, não em `toTranslate`, e o custo do arquivo cai na
 * proporção dos tokens de origem dessas falas. Linhas curtas já levam a anterior no hash, então só
 * se repetem com o mesmo contexto, como no cache. Local e determinístico.
 */
export function batchPreflight(
  items: readonly BatchEstimateItem[]
): Omit<NonNullable<Batch['preflight']>, 'awaiting'> {
  const seen = new Map<string, Set<string>>()
  let cost: Range | null = { low: 0, high: 0 }
  let toTranslate = 0
  let repeated = 0
  let approximate = false
  for (const { estimate: e, repeats } of items) {
    const share = repeats ? repeatedShare(repeats, seen) : { lines: 0, tokens: 0 }
    toTranslate += e.lines.toTranslate - share.lines
    repeated += share.lines
    approximate ||= e.approximate
    cost = cost && e.cost ? sum(cost, scale(e.cost, 1 - share.tokens)) : null
  }
  return { toTranslate, repeated, cost, approximate }
}

/** Falas do arquivo já vistas no grupo e a fração dos seus tokens; registra as novas. */
function repeatedShare(
  r: RepeatKeys,
  seen: Map<string, Set<string>>
): { lines: number; tokens: number } {
  let group = seen.get(r.group)
  if (!group) seen.set(r.group, (group = new Set()))
  let lines = 0
  let dup = 0
  let all = 0
  for (const [i, hash] of r.hashes.entries()) {
    const tokens = r.tokens[i] ?? 0
    all += tokens
    if (group.has(hash)) {
      lines++
      dup += tokens
    }
  }
  for (const hash of r.hashes) group.add(hash)
  if (!lines) return { lines: 0, tokens: 0 }
  // Sem tokens (só tags?): a proporção das falas.
  return { lines, tokens: all ? dup / all : lines / r.hashes.length }
}

const scale = (r: Range, f: number): Range => ({ low: r.low * f, high: r.high * f })

function sum(a: Range, b: Range): Range {
  return { low: a.low + b.low, high: a.high + b.high }
}
