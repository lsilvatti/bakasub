import { basename } from 'node:path'
import type { JobStatus } from '../../shared/ipc-contract'
import { canonicalLang, mediaScope, promptHash } from '../memory/memory-key'
import type { Artifacts } from './artifacts'
import type { JobSpec } from './job-spec'

/** O que o aquecimento precisa de um job: um subconjunto de `JobRow`. */
export interface WarmupRow {
  readonly id: string
  readonly batchId: string | null
  readonly status: JobStatus
  readonly spec: unknown
  readonly artifacts: unknown
  readonly createdAt: Date
}

/**
 * Grupo de cache: a chave do Job Memory sem o `context_hash` (idioma de destino canônico, modelo,
 * `promptHash` e obra). `null` = o job não participa do aquecimento: não traduz, ou ignora as
 * traduções salvas (`memory: 'skip'`), caso em que esperar o 1º arquivo não traria nenhum hit.
 */
export function cacheGroupKey(spec: unknown): string | null {
  const s = spec as JobSpec | null
  if (!s || (s.kind !== 'translate' && s.kind !== 'pipeline')) return null
  if (s.memory === 'skip') return null
  let lang = s.targetLang
  try {
    lang = canonicalLang(s.targetLang)
  } catch {
    // Tag inválida: a tradução falha de qualquer jeito; agrupa pelo texto cru.
  }
  return [
    lang,
    s.preset.model,
    promptHash(s.preset.glossary, s.preset.prompt),
    mediaScope(s.media?.details)
  ].join('\u0000')
}

type TranslatingSpec = Extract<JobSpec, { kind: 'translate' | 'pipeline' }>

const episodeOf = (spec: unknown): { season: number; episode: number } | undefined =>
  (spec as TranslatingSpec).media?.episode ?? undefined

/** Ordem do lote: temporada/episódio da obra; sem episódio, nome do arquivo; por fim, inserção. */
function batchOrder(a: WarmupRow, b: WarmupRow): number {
  const ea = episodeOf(a.spec)
  const eb = episodeOf(b.spec)
  if (ea && eb && (ea.season !== eb.season || ea.episode !== eb.episode))
    return ea.season - eb.season || ea.episode - eb.episode
  if (!ea || !eb) {
    const byName = basename((a.spec as JobSpec).source).localeCompare(
      basename((b.spec as JobSpec).source),
      undefined,
      { numeric: true, sensitivity: 'base' }
    )
    if (byName) return byName
  }
  return a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)
}

/** 1º arquivo de cada grupo de cache do lote, pela chave do grupo. */
function leaders(batch: readonly WarmupRow[]): {
  keyOf: Map<string, string | null>
  leaderOf: Map<string, WarmupRow>
} {
  const keyOf = new Map<string, string | null>()
  const leaderOf = new Map<string, WarmupRow>()
  for (const r of batch) {
    const key = cacheGroupKey(r.spec)
    keyOf.set(r.id, key)
    if (key === null) continue
    const current = leaderOf.get(key)
    if (!current || batchOrder(r, current) < 0) leaderOf.set(key, r)
  }
  return { keyOf, leaderOf }
}

/** 1º arquivo do grupo de cache de `row` dentro do lote; `null` = `row` fora de qualquer grupo. */
export function warmupLeader(row: WarmupRow, batch: readonly WarmupRow[]): WarmupRow | null {
  const { keyOf, leaderOf } = leaders(batch.some((r) => r.id === row.id) ? batch : [...batch, row])
  const key = keyOf.get(row.id)
  return key ? (leaderOf.get(key) ?? null) : null
}

/**
 * Jobs do lote que ainda não podem traduzir: o 1º arquivo do seu grupo vai traduzir (na fila ou
 * rodando) e ainda não gravou a tradução. Qualquer outro estado do 1º (terminal, aguardando
 * confirmação) libera o grupo: nada fica preso esperando um arquivo que não vai traduzir agora.
 * Nova tentativa de falas (`artifacts.patch`) não espera: traduz só as falas que falharam.
 * Uma passada pelo lote (a chave tem um sha256): a fila chama isto a cada consumo.
 */
export function heldForWarmup(batch: readonly WarmupRow[]): Set<string> {
  return heldWith(batch, leaders(batch))
}

/** `heldForWarmup` com os líderes já calculados (a chave tem um sha256: uma vez por consulta). */
function heldWith(batch: readonly WarmupRow[], groups: ReturnType<typeof leaders>): Set<string> {
  const { keyOf, leaderOf } = groups
  const held = new Set<string>()
  for (const r of batch) {
    const key = keyOf.get(r.id)
    if (!r.batchId || !key || (r.artifacts as Artifacts | null)?.patch) continue
    const leader = leaderOf.get(key)!
    if (leader.id === r.id) continue
    if (leader.status !== 'queued' && leader.status !== 'running') continue
    if (!(leader.artifacts as Artifacts | null)?.translate) held.add(r.id)
  }
  return held
}

/** `heldForWarmup` para um job só; `batch` deve conter `row` (ou ele é acrescentado). */
export function isHeldForWarmup(row: WarmupRow, batch: readonly WarmupRow[]): boolean {
  const rows = [...batch.filter((r) => r.id !== row.id), row]
  return heldForWarmup(rows).has(row.id)
}

/**
 * Vagas da fila que o 1º arquivo de um grupo pode usar na tradução: a dele mais uma por arquivo
 * do grupo esperando por ele, até `concurrency` (`jobs.concurrency`). Essas vagas ficariam com os
 * arquivos que esperam; o tradutor as converte em lanes (`translateDocument`, `laneShare`), que
 * passam pelo mesmo `RateLimiter` das outras. 1 = fora de grupo, sem ninguém esperando, ou
 * `row` não é o 1º do grupo.
 */
export function warmupLaneShare(
  row: WarmupRow,
  batch: readonly WarmupRow[],
  concurrency: number
): number {
  if (!row.batchId || (row.artifacts as Artifacts | null)?.patch) return 1
  const rows = [...batch.filter((r) => r.id !== row.id), row]
  const groups = leaders(rows)
  const key = groups.keyOf.get(row.id)
  if (!key || groups.leaderOf.get(key)?.id !== row.id) return 1
  const byId = new Map(rows.map((r) => [r.id, r]))
  let waiting = 0
  for (const id of heldWith(rows, groups)) {
    const r = byId.get(id)!
    // Só quem vai traduzir quando ele liberar (na fila ou até a tradução, antes de voltar a ela).
    // `keyOf` já tem a chave de todos: sem recalcular o hash por job.
    if ((r.status === 'queued' || r.status === 'running') && groups.keyOf.get(id) === key) waiting++
  }
  return Math.max(1, Math.min(Math.floor(concurrency), 1 + waiting))
}
