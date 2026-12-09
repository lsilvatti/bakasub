import { and, count, desc, eq, inArray, sql } from 'drizzle-orm'
import type { JobStatus } from '../../../shared/ipc-contract'
import type { Database } from '../init'
import { batches, jobs } from '../schema'
import type { NewJob } from './job.repository'

export type BatchRow = typeof batches.$inferSelect
export type NewBatch = Omit<typeof batches.$inferInsert, 'createdAt'>

export class BatchRepository {
  constructor(
    private readonly db: Database,
    private readonly now: () => number = Date.now
  ) {}

  /** Tudo ou nada: o batch e todos os seus jobs. */
  async insertWithJobs(batch: NewBatch, items: readonly NewJob[]): Promise<BatchRow> {
    const at = new Date(this.now())
    return this.db.transaction(async (tx) => {
      const [row] = await tx
        .insert(batches)
        .values({ ...batch, createdAt: at })
        .returning()
      // Mesmo instante para todos: a ordem FIFO dentro do batch vem do id sequencial abaixo.
      for (const [i, j] of items.entries())
        await tx.insert(jobs).values({
          progress: { step: null },
          artifacts: {},
          ...j,
          batchId: batch.id,
          createdAt: new Date(at.getTime() + i),
          updatedAt: at
        })
      return row
    })
  }

  async get(id: string): Promise<BatchRow | null> {
    const [row] = await this.db.select().from(batches).where(eq(batches.id, id))
    return row ?? null
  }

  list(limit = 100): Promise<BatchRow[]> {
    return this.db.select().from(batches).orderBy(desc(batches.createdAt)).limit(limit)
  }

  async counts(id: string): Promise<Partial<Record<JobStatus, number>>> {
    const rows = await this.db
      .select({ status: jobs.status, n: count() })
      .from(jobs)
      .where(eq(jobs.batchId, id))
      .groupBy(jobs.status)
    return Object.fromEntries(rows.map((r) => [r.status, r.n]))
  }

  /** `counts()` de vários lotes numa única query agregada (listagem sem N+1). */
  async countsMany(
    ids: readonly string[]
  ): Promise<Map<string, Partial<Record<JobStatus, number>>>> {
    const out = new Map<string, Partial<Record<JobStatus, number>>>()
    if (ids.length === 0) return out
    const rows = await this.db
      .select({ batchId: jobs.batchId, status: jobs.status, n: count() })
      .from(jobs)
      .where(inArray(jobs.batchId, [...ids]))
      .groupBy(jobs.batchId, jobs.status)
    for (const r of rows) {
      if (!r.batchId) continue
      const c = out.get(r.batchId) ?? {}
      c[r.status] = r.n
      out.set(r.batchId, c)
    }
    return out
  }

  async jobIds(id: string): Promise<string[]> {
    const rows = await this.db.select({ id: jobs.id }).from(jobs).where(eq(jobs.batchId, id))
    return rows.map((r) => r.id)
  }

  /**
   * Marca `options.totalDecided` se ainda não estiver marcado (compare-and-set numa só instrução).
   * `true` só para quem marcou: a decisão do custo total do lote acontece uma vez, mesmo após reinício.
   */
  async claimTotalDecision(id: string): Promise<boolean> {
    const rows = await this.db
      .update(batches)
      .set({ options: sql`json_set(${batches.options}, '$.totalDecided', json('true'))` })
      .where(
        and(
          eq(batches.id, id),
          sql`coalesce(json_extract(${batches.options}, '$.totalDecided'), 0) = 0`
        )
      )
      .returning({ id: batches.id })
    return rows.length > 0
  }

  async delete(id: string): Promise<void> {
    await this.db.delete(batches).where(eq(batches.id, id))
  }

  /**
   * Apaga os lotes sem nenhum job (todos removidos da fila). Seguro contra criação concorrente:
   * `insertWithJobs` grava lote e jobs na mesma transação. Devolve os ids apagados.
   */
  async deleteOrphans(): Promise<string[]> {
    const rows = await this.db
      .delete(batches)
      .where(sql`not exists (select 1 from ${jobs} where ${jobs.batchId} = ${batches.id})`)
      .returning({ id: batches.id })
    return rows.map((r) => r.id)
  }
}
