import { and, asc, count, desc, eq, inArray, sql, type SQL } from 'drizzle-orm'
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

  list(limit = 200): Promise<JobRow[]> {
    return this.db.select().from(jobs).orderBy(desc(jobs.createdAt), desc(jobs.id)).limit(limit)
  }

  /** Colunas leves para métricas agregadas, sem carregar `spec` nem `artifacts`. */
  statsRows(): Promise<Pick<JobRow, 'status' | 'progress' | 'result'>[]> {
    return this.db
      .select({ status: jobs.status, progress: jobs.progress, result: jobs.result })
      .from(jobs)
  }

  /**
   * Impressão digital da tabela em O(log n) (`jobs_updated_at_idx`): muda em todo insert, delete
   * e `update` (que sempre carimba `updated_at`). Invalida caches derivados de `statsRows`.
   */
  async statsFingerprint(): Promise<string> {
    const row = await this.db.get<{ n: number; u: number | null }>(
      sql`SELECT COUNT(*) AS n, MAX(${jobs.updatedAt}) AS u FROM ${jobs}`
    )
    return `${row?.n ?? 0}:${row?.u ?? ''}`
  }

  /** Página de jobs mais recentes com total exato para paginação. */
  async listPage(opts: {
    limit: number
    offset: number
    status?: JobRow['status']
  }): Promise<{ total: number; rows: JobRow[] }> {
    const where = opts.status ? eq(jobs.status, opts.status) : undefined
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

  /** Fila em FIFO. */
  queued(): Promise<JobRow[]> {
    return this.db
      .select()
      .from(jobs)
      .where(eq(jobs.status, 'queued'))
      .orderBy(asc(jobs.createdAt), asc(jobs.id))
  }

  /**
   * Todos os jobs de um lote, sem teto (`jobs_batch_status_idx`), do mais recente ao mais antigo como
   * `list()`. Usado pelo aquecimento do cache e pelo `BatchService` (lotes de até 2.000 arquivos).
   */
  byBatch(batchId: string): Promise<JobRow[]> {
    return this.db
      .select()
      .from(jobs)
      .where(eq(jobs.batchId, batchId))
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
      .where(eq(jobs.batchId, batchId))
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

  /** Só o `spec` dos jobs nos status dados (sem limite). */
  async specsByStatus(statuses: readonly JobRow['status'][]): Promise<unknown[]> {
    const rows = await this.db
      .select({ spec: jobs.spec })
      .from(jobs)
      .where(inArray(jobs.status, [...statuses]))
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

  /** Ids dos jobs nos status dados (sem limite: a limpeza da fila não pode deixar sobras). */
  async idsByStatus(statuses: readonly JobRow['status'][]): Promise<string[]> {
    const rows = await this.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(inArray(jobs.status, [...statuses]))
    return rows.map((r) => r.id)
  }

  /** Um único DELETE (atômico). */
  async deleteMany(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return
    await this.db.delete(jobs).where(inArray(jobs.id, [...ids]))
  }
}
