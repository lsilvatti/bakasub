import { and, asc, count, desc, eq, gte, inArray, isNull, lt, sql, type SQL } from 'drizzle-orm'
import type { Database } from '../init'
import { jobs } from '../schema'

export type JobRow = typeof jobs.$inferSelect
export type NewJob = Pick<typeof jobs.$inferInsert, 'id' | 'kind' | 'spec' | 'status'> &
  Partial<Pick<typeof jobs.$inferInsert, 'batchId'>>
export type JobPatch = Partial<
  Pick<
    typeof jobs.$inferInsert,
    | 'spec'
    | 'status'
    | 'step'
    | 'progress'
    | 'artifacts'
    | 'result'
    | 'error'
    | 'attempt'
    | 'startedAt'
    | 'finishedAt'
  >
>

export interface AwaitingPreflightRow {
  readonly id: string
  readonly batchId: string
  /** `result.preflight` (JSON cru). */
  readonly estimate: unknown
  /** `artifacts.preflight.repeats` (JSON cru). */
  readonly repeats: unknown
}

/**
 * Projeção do aquecimento do cache (`jobs/warmup.ts`): sem `result`, `progress` nem os artefatos
 * (cobertura, prompt, amostras), que são o grosso da linha. `artifacts` carrega só os dois
 * marcadores que o aquecimento lê.
 */
export type WarmupRowProjection = Pick<
  JobRow,
  'id' | 'batchId' | 'status' | 'spec' | 'createdAt'
> & {
  readonly artifacts: { readonly patch?: true; readonly translate?: true }
}

/** `json_extract` devolve objetos como texto JSON; ausente = `null`. */
function parseJson(raw: string | null): unknown {
  if (raw === null || raw === undefined) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/**
 * Teto da busca por texto no histórico: só os N jobs mais recentes que passam nos outros filtros
 * entram na comparação. `spec` é JSON e o nome do arquivo/obra não tem índice: sem teto seria uma
 * varredura da tabela inteira a cada tecla.
 */
export const HISTORY_SEARCH_WINDOW = 2000

/** Sem acento nem caixa (o `lower()` do SQLite só cobre ASCII). */
function fold(text: string | null | undefined): string {
  return (text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

export interface HistoryQuery {
  limit: number
  offset: number
  /** Estados que o histórico lista (os terminais, ou o do filtro). */
  statuses: readonly JobRow['status'][]
  from?: Date
  to?: Date
  query?: string
}

/** Persistência dos jobs. Cada `update` é um único statement (atômico). */
export class JobRepository {
  constructor(
    private readonly db: Database,
    private readonly now: () => number = Date.now
  ) {}

  async insert(job: NewJob): Promise<JobRow> {
    const at = new Date(this.now())
    const [row] = await this.db
      .insert(jobs)
      .values({ progress: { step: null }, artifacts: {}, ...job, createdAt: at, updatedAt: at })
      .returning()
    return row
  }

  async get(id: string): Promise<JobRow | null> {
    const [row] = await this.db.select().from(jobs).where(eq(jobs.id, id))
    return row ?? null
  }

  /** A Fila: só jobs não arquivados, do mais recente ao mais antigo (`jobs_archived_created_idx`). */
  list(limit = 200): Promise<JobRow[]> {
    return this.db
      .select()
      .from(jobs)
      .where(isNull(jobs.archivedAt))
      .orderBy(desc(jobs.createdAt), desc(jobs.id))
      .limit(limit)
  }

  /**
   * Colunas leves para métricas agregadas, sem carregar `spec` nem `artifacts`. Inclui os arquivados:
   * tirar um job da Fila não muda custo, contadores nem taxa de cache (`/api/v1/stats`).
   */
  statsRows(): Promise<Pick<JobRow, 'status' | 'progress' | 'result' | 'archivedAt'>[]> {
    return this.db
      .select({
        status: jobs.status,
        progress: jobs.progress,
        result: jobs.result,
        archivedAt: jobs.archivedAt
      })
      .from(jobs)
  }

  /**
   * Impressão digital da tabela em O(log n) (`jobs_updated_at_idx`): muda em todo insert, delete
   * e `update` (que sempre carimba `updated_at`), e o número de arquivados cobre um arquivamento no
   * mesmo milissegundo. Invalida caches derivados de `statsRows`.
   */
  async statsFingerprint(): Promise<string> {
    const row = await this.db.get<{ n: number; u: number | null; a: number }>(
      sql`SELECT COUNT(*) AS n, MAX(${jobs.updatedAt}) AS u, COUNT(${jobs.archivedAt}) AS a FROM ${jobs}`
    )
    return `${row?.n ?? 0}:${row?.u ?? ''}:${row?.a ?? 0}`
  }

  /**
   * Página de jobs mais recentes com total exato para paginação. Sem os arquivados, salvo
   * `includeArchived`.
   */
  async listPage(opts: {
    limit: number
    offset: number
    status?: JobRow['status']
    includeArchived?: boolean
  }): Promise<{ total: number; rows: JobRow[] }> {
    const where = and(
      opts.status ? eq(jobs.status, opts.status) : undefined,
      opts.includeArchived ? undefined : isNull(jobs.archivedAt)
    )
    const [agg] = await this.db.select({ total: count() }).from(jobs).where(where)
    const rows = await this.db
      .select()
      .from(jobs)
      .where(where)
      .orderBy(desc(jobs.createdAt), desc(jobs.id))
      .limit(opts.limit)
      .offset(opts.offset)
    return { total: agg.total, rows }
  }

  /**
   * Histórico: jobs nos `statuses` dados, arquivados ou não, do mais recente ao mais antigo, com
   * total exato. Sem `query` usa `jobs_status_idx` (status, created_at) e `LIMIT/OFFSET`. Com
   * `query` compara nome do arquivo (sem a pasta) e título da obra/episódio, só nos
   * `HISTORY_SEARCH_WINDOW` mais recentes, lendo duas colunas extraídas do JSON (nunca o `spec`
   * inteiro); `total` conta os acertos dentro dessa janela.
   */
  async historyPage(opts: HistoryQuery): Promise<{ total: number; rows: JobRow[] }> {
    const where = and(
      inArray(jobs.status, [...opts.statuses]),
      opts.from ? gte(jobs.createdAt, opts.from) : undefined,
      opts.to ? lt(jobs.createdAt, opts.to) : undefined
    )
    const needle = fold(opts.query?.trim())
    if (!needle) {
      const [agg] = await this.db.select({ total: count() }).from(jobs).where(where)
      const rows = await this.db
        .select()
        .from(jobs)
        .where(where)
        .orderBy(desc(jobs.createdAt), desc(jobs.id))
        .limit(opts.limit)
        .offset(opts.offset)
      return { total: agg.total, rows }
    }
    const candidates = await this.db
      .select({
        id: jobs.id,
        source: sql<string | null>`json_extract(${jobs.spec}, '$.source')`,
        title: sql<string | null>`json_extract(${jobs.spec}, '$.media.details.title')`,
        episode: sql<string | null>`json_extract(${jobs.spec}, '$.media.episode.title')`
      })
      .from(jobs)
      .where(where)
      .orderBy(desc(jobs.createdAt), desc(jobs.id))
      .limit(HISTORY_SEARCH_WINDOW)
    const hits = candidates.filter(
      (c) =>
        fold(c.source?.split(/[\\/]/).pop()).includes(needle) ||
        fold(c.title).includes(needle) ||
        fold(c.episode).includes(needle)
    )
    const ids = hits.slice(opts.offset, opts.offset + opts.limit).map((h) => h.id)
    const byId = new Map((await this.rowsByIds(ids)).map((r) => [r.id, r]))
    return {
      total: hits.length,
      rows: ids.flatMap((id) => {
        const r = byId.get(id)
        return r ? [r] : []
      })
    }
  }

  /** Ids arquivados antes de `cutoff` (quando o job saiu da Fila). */
  async archivedIdsBefore(cutoff: Date): Promise<string[]> {
    const rows = await this.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(lt(jobs.archivedAt, cutoff)))
    return rows.map((r) => r.id)
  }

  /** Fila em FIFO. */
  queued(): Promise<JobRow[]> {
    return this.db
      .select()
      .from(jobs)
      .where(eq(jobs.status, 'queued'))
      .orderBy(asc(jobs.createdAt), asc(jobs.id))
  }

  /**
   * Todos os jobs não arquivados de um lote, sem teto (`jobs_batch_status_idx`), do mais recente ao
   * mais antigo como `list()`. Usado pelo aquecimento do cache e pelo `BatchService` (lotes de até 2.000 arquivos).
   */
  byBatch(batchId: string): Promise<JobRow[]> {
    return this.db
      .select()
      .from(jobs)
      .where(and(eq(jobs.batchId, batchId), isNull(jobs.archivedAt)))
      .orderBy(desc(jobs.createdAt), desc(jobs.id))
  }

  /**
   * Jobs de um lote na projeção do aquecimento (`WarmupRowProjection`): o que `heldForWarmup` e
   * `warmupLaneShare` leem, sem carregar `artifacts` inteiro (a fila consulta isto a cada consumo).
   * Mesma ordem de `byBatch`.
   */
  async warmupRowsByBatch(batchId: string): Promise<WarmupRowProjection[]> {
    const present = (path: string): SQL<number> =>
      sql<number>`coalesce(json_type(${jobs.artifacts}, ${path}), 'null') <> 'null'`
    const rows = await this.db
      .select({
        id: jobs.id,
        batchId: jobs.batchId,
        status: jobs.status,
        spec: jobs.spec,
        createdAt: jobs.createdAt,
        hasPatch: present('$.patch'),
        hasTranslate: present('$.translate')
      })
      .from(jobs)
      .where(and(eq(jobs.batchId, batchId), isNull(jobs.archivedAt)))
      .orderBy(desc(jobs.createdAt), desc(jobs.id))
    return rows.map(({ hasPatch, hasTranslate, ...r }) => ({
      ...r,
      artifacts: {
        ...(hasPatch ? { patch: true as const } : {}),
        ...(hasTranslate ? { translate: true as const } : {})
      }
    }))
  }

  /**
   * Projeção leve dos jobs em `awaiting-confirmation` dos lotes dados: só a estimativa
   * (`result.preflight`) e as chaves de repetição (`artifacts.preflight.repeats`), extraídas no
   * SQLite sem carregar `spec`, a cobertura completa nem o resto dos artefatos. Uma query para
   * todos os lotes (sem N+1). Os valores saem como JSON cru: quem os tipa é o `JobManager`.
   */
  async awaitingPreflights(batchIds: readonly string[]): Promise<AwaitingPreflightRow[]> {
    if (batchIds.length === 0) return []
    const rows = await this.db
      .select({
        id: jobs.id,
        batchId: jobs.batchId,
        estimate: sql<string | null>`json_extract(${jobs.result}, '$.preflight')`,
        repeats: sql<string | null>`json_extract(${jobs.artifacts}, '$.preflight.repeats')`
      })
      .from(jobs)
      .where(and(inArray(jobs.batchId, [...batchIds]), eq(jobs.status, 'awaiting-confirmation')))
      .orderBy(desc(jobs.createdAt), desc(jobs.id))
    return rows.map((r) => ({
      id: r.id,
      batchId: r.batchId as string,
      estimate: parseJson(r.estimate),
      repeats: parseJson(r.repeats)
    }))
  }

  async update(id: string, patch: JobPatch): Promise<void> {
    await this.db
      .update(jobs)
      .set({ ...patch, updatedAt: new Date(this.now()) })
      .where(eq(jobs.id, id))
  }

  /**
   * Como `update`, mas só toca o job se ele ainda estiver `running`: uma escrita de progresso
   * atrasada não sobrescreve o estado de quem já terminou, pausou ou voltou à fila.
   */
  async updateWhileRunning(id: string, patch: JobPatch): Promise<void> {
    await this.db
      .update(jobs)
      .set({ ...patch, updatedAt: new Date(this.now()) })
      .where(and(eq(jobs.id, id), eq(jobs.status, 'running')))
  }

  /** Não terminais (fila, rodando, aguardando). */
  active(): Promise<JobRow[]> {
    return this.db
      .select()
      .from(jobs)
      .where(inArray(jobs.status, ['queued', 'running', 'awaiting-confirmation']))
  }

  /** Só o `spec` dos jobs não arquivados nos status dados (sem limite). */
  async specsByStatus(statuses: readonly JobRow['status'][]): Promise<unknown[]> {
    const rows = await this.db
      .select({ spec: jobs.spec })
      .from(jobs)
      .where(and(inArray(jobs.status, [...statuses]), isNull(jobs.archivedAt)))
    return rows.map((r) => r.spec)
  }

  /** Boot: o que estava rodando quando o app morreu. */
  async markInterrupted(): Promise<number> {
    const res = await this.db
      .update(jobs)
      .set({ status: 'interrupted', updatedAt: new Date(this.now()) })
      // `awaiting-confirmation` não estava rodando: continua aguardando após o reinício.
      .where(eq(jobs.status, 'running'))
    return res.rowsAffected
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(jobs).where(eq(jobs.id, id))
  }

  /** Ids dos jobs não arquivados nos status dados (sem limite: a limpeza da fila não pode deixar sobras). */
  async idsByStatus(statuses: readonly JobRow['status'][]): Promise<string[]> {
    const rows = await this.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(inArray(jobs.status, [...statuses]), isNull(jobs.archivedAt)))
    return rows.map((r) => r.id)
  }

  /** Linhas dos ids dados (a ordem não é garantida). */
  rowsByIds(ids: readonly string[]): Promise<JobRow[]> {
    if (ids.length === 0) return Promise.resolve([])
    return this.db
      .select()
      .from(jobs)
      .where(inArray(jobs.id, [...ids]))
  }

  /**
   * Arquiva jobs terminais: grava `archived_at` e troca `artifacts` pelo que o job guarda depois de
   * sair da Fila, numa transação (tudo ou nada). Só toca quem ainda é terminal e não arquivado: um
   * job que voltou à fila entre a leitura e a escrita fica como está. Devolve os ids arquivados.
   */
  async archiveMany(
    entries: readonly { id: string; artifacts: Record<string, unknown> }[],
    terminal: readonly JobRow['status'][]
  ): Promise<string[]> {
    if (entries.length === 0) return []
    const at = new Date(this.now())
    return this.db.transaction(async (tx) => {
      const archived: string[] = []
      for (const e of entries) {
        const rows = await tx
          .update(jobs)
          .set({ artifacts: e.artifacts, archivedAt: at, updatedAt: at })
          .where(
            and(eq(jobs.id, e.id), isNull(jobs.archivedAt), inArray(jobs.status, [...terminal]))
          )
          .returning({ id: jobs.id })
        if (rows.length) archived.push(e.id)
      }
      return archived
    })
  }

  /** Um único DELETE (atômico). */
  async deleteMany(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return
    await this.db.delete(jobs).where(inArray(jobs.id, [...ids]))
  }

  /** Apaga só os que ainda são terminais, num DELETE; devolve os ids apagados (um job reaberto fica). */
  async deleteTerminal(
    ids: readonly string[],
    terminal: readonly JobRow['status'][]
  ): Promise<string[]> {
    if (ids.length === 0) return []
    const rows = await this.db
      .delete(jobs)
      .where(and(inArray(jobs.id, [...ids]), inArray(jobs.status, [...terminal])))
      .returning({ id: jobs.id })
    return rows.map((r) => r.id)
  }
}
