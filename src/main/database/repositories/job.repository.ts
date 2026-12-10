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
  /** Raw JSON from `result.preflight`. */
  readonly estimate: unknown
  /** Raw JSON from `artifacts.preflight.repeats`. */
  readonly repeats: unknown
}

/**
 * Lightweight projection for cache warmup (`jobs/warmup.ts`), omitting bulky `result`, `progress`,
 * and full `artifacts` payloads. `artifacts` carries only the two presence flags warmup reads.
 */
export type WarmupRowProjection = Pick<
  JobRow,
  'id' | 'batchId' | 'status' | 'spec' | 'createdAt'
> & {
  readonly artifacts: { readonly patch?: true; readonly translate?: true }
}

/** `json_extract` returns JSON objects as text, or `null` when absent. */
function parseJson(raw: string | null): unknown {
  if (raw === null || raw === undefined) return null
  try {
    return JSON.parse(raw)
  } catch {
    return null
  }
}

/**
 * Upper bound on history text search candidates: `spec` is unindexed JSON, so without a cap every
 * keystroke would scan the entire table.
 */
export const HISTORY_SEARCH_WINDOW = 2000

/** Strips diacritics and lowercases text (SQLite `lower()` only handles ASCII). */
function fold(text: string | null | undefined): string {
  return (text ?? '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
}

export interface HistoryQuery {
  limit: number
  offset: number
  /** Statuses included in history (terminal states or an explicit filter). */
  statuses: readonly JobRow['status'][]
  from?: Date
  to?: Date
  query?: string
}

/** Job persistence. Each `update` executes as a single atomic statement. */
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

  /** Queue view: non-archived jobs, newest first (`jobs_archived_created_idx`). */
  list(limit = 200): Promise<JobRow[]> {
    return this.db
      .select()
      .from(jobs)
      .where(isNull(jobs.archivedAt))
      .orderBy(desc(jobs.createdAt), desc(jobs.id))
      .limit(limit)
  }

  /**
   * Lightweight columns for aggregate stats, excluding `spec` and `artifacts`. Includes archived
   * jobs so removing a job from the Queue does not alter totals or cache rates (`/api/v1/stats`).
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
   * O(log n) table fingerprint (`jobs_updated_at_idx`) to invalidate caches derived from
   * `statsRows`. Includes archived count to catch archives occurring within the same millisecond.
   */
  async statsFingerprint(): Promise<string> {
    const row = await this.db.get<{ n: number; u: number | null; a: number }>(
      sql`SELECT COUNT(*) AS n, MAX(${jobs.updatedAt}) AS u, COUNT(${jobs.archivedAt}) AS a FROM ${jobs}`
    )
    return `${row?.n ?? 0}:${row?.u ?? ''}:${row?.a ?? 0}`
  }

  /** Paginated newest-first jobs with exact total count. Excludes archived unless `includeArchived`. */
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
   * History query (archived or not), newest first, with exact total. Without `query`, uses
   * `jobs_status_idx` directly; with `query`, matches filename (excluding directory) and
   * work/episode title within the latest `HISTORY_SEARCH_WINDOW` rows.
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

  /** Returns IDs of jobs archived before `cutoff`. */
  async archivedIdsBefore(cutoff: Date): Promise<string[]> {
    const rows = await this.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(lt(jobs.archivedAt, cutoff)))
    return rows.map((r) => r.id)
  }

  /** Queued jobs in FIFO order. */
  queued(): Promise<JobRow[]> {
    return this.db
      .select()
      .from(jobs)
      .where(eq(jobs.status, 'queued'))
      .orderBy(asc(jobs.createdAt), asc(jobs.id))
  }

  /**
   * All non-archived jobs in a batch with no row cap (`jobs_batch_status_idx`), newest first.
   * Used by cache warmup and `BatchService` (batches up to 2,000 files).
   */
  byBatch(batchId: string): Promise<JobRow[]> {
    return this.db
      .select()
      .from(jobs)
      .where(and(eq(jobs.batchId, batchId), isNull(jobs.archivedAt)))
      .orderBy(desc(jobs.createdAt), desc(jobs.id))
  }

  /**
   * Batch jobs in `WarmupRowProjection` shape for `heldForWarmup` and `warmupLaneShare`, avoiding
   * full `artifacts` deserialization on every queue poll. Same order as `byBatch`.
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
   * Lightweight projection of `awaiting-confirmation` jobs across batches in a single query,
   * extracting only `result.preflight` and `artifacts.preflight.repeats` as raw JSON.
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
   * Updates a job only if still `running`, preventing late progress writes from overwriting
   * terminal, paused, or requeued states.
   */
  async updateWhileRunning(id: string, patch: JobPatch): Promise<void> {
    await this.db
      .update(jobs)
      .set({ ...patch, updatedAt: new Date(this.now()) })
      .where(and(eq(jobs.id, id), eq(jobs.status, 'running')))
  }

  /** Non-terminal jobs (`queued`, `running`, `awaiting-confirmation`). */
  active(): Promise<JobRow[]> {
    return this.db
      .select()
      .from(jobs)
      .where(inArray(jobs.status, ['queued', 'running', 'awaiting-confirmation']))
  }

  /** Returns only `spec` for non-archived jobs matching `statuses` (uncapped). */
  async specsByStatus(statuses: readonly JobRow['status'][]): Promise<unknown[]> {
    const rows = await this.db
      .select({ spec: jobs.spec })
      .from(jobs)
      .where(and(inArray(jobs.status, [...statuses]), isNull(jobs.archivedAt)))
    return rows.map((r) => r.spec)
  }

  /** Marks jobs that were `running` when the app terminated as `interrupted` on boot. */
  async markInterrupted(): Promise<number> {
    const res = await this.db
      .update(jobs)
      .set({ status: 'interrupted', updatedAt: new Date(this.now()) })
      // `awaiting-confirmation` jobs were idle and remain awaiting after restart.
      .where(eq(jobs.status, 'running'))
    return res.rowsAffected
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(jobs).where(eq(jobs.id, id))
  }

  /** Uncapped IDs of non-archived jobs matching `statuses` (queue cleanup must not leave leftovers). */
  async idsByStatus(statuses: readonly JobRow['status'][]): Promise<string[]> {
    const rows = await this.db
      .select({ id: jobs.id })
      .from(jobs)
      .where(and(inArray(jobs.status, [...statuses]), isNull(jobs.archivedAt)))
    return rows.map((r) => r.id)
  }

  /** Fetches rows by ID (order is not guaranteed). */
  rowsByIds(ids: readonly string[]): Promise<JobRow[]> {
    if (ids.length === 0) return Promise.resolve([])
    return this.db
      .select()
      .from(jobs)
      .where(inArray(jobs.id, [...ids]))
  }

  /**
   * Atomically archives terminal non-archived jobs, setting `archived_at` and replacing `artifacts`
   * with pruned data. Skips jobs that transitioned out of terminal states; returns archived IDs.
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

  /** Atomic bulk delete. */
  async deleteMany(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return
    await this.db.delete(jobs).where(inArray(jobs.id, [...ids]))
  }

  /** Atomically deletes only jobs still in a terminal state and returns deleted IDs. */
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
