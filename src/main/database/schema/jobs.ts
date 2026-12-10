import { sql } from 'drizzle-orm'
import { index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'
import type {
  JobKind,
  JobProgress,
  JobResult,
  JobStatus,
  JobStep
} from '../../../shared/ipc-contract'

/**
 * Persisted jobs. `spec` is the validated, frozen request (including a snapshot of the preset);
 * `artifacts` stores per-step outputs (with size and SHA-256) for step-level resume on retry.
 * See `docs/jobs.md`.
 */
export const jobs = sqliteTable(
  'jobs',
  {
    id: text('id').primaryKey(),
    kind: text('kind').$type<JobKind>().notNull(),
    batchId: text('batch_id'),
    status: text('status').$type<JobStatus>().notNull(),
    step: text('step').$type<JobStep>(),
    spec: text('spec', { mode: 'json' }).$type<unknown>().notNull(),
    progress: text('progress', { mode: 'json' }).$type<JobProgress>().notNull(),
    artifacts: text('artifacts', { mode: 'json' }).$type<Record<string, unknown>>().notNull(),
    result: text('result', { mode: 'json' }).$type<JobResult>(),
    error: text('error', { mode: 'json' }).$type<{ code: string; message: string }>(),
    attempt: integer('attempt').notNull().default(1),
    createdAt: integer('created_at', { mode: 'timestamp_ms' })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .default(sql`(unixepoch() * 1000)`),
    startedAt: integer('started_at', { mode: 'timestamp_ms' }),
    finishedAt: integer('finished_at', { mode: 'timestamp_ms' }),
    /**
     * Archived timestamp: removed from the Queue (`jobs:remove` / `jobs:clear-completed`) while
     * keeping metadata (cost, model, warnings, coverage) without workdir or resume artifacts.
     * `NULL` means visible in the Queue.
     */
    archivedAt: integer('archived_at', { mode: 'timestamp_ms' })
  },
  (t) => [
    index('jobs_status_idx').on(t.status, t.createdAt),
    // Leading `batch_id` serves batch-only lookups (`byBatch`); combined with `status` it covers
    // batch counts (`countsMany`) and `awaitingPreflights`.
    index('jobs_batch_status_idx').on(t.batchId, t.status),
    // O(log n) `MAX(updated_at)` for cheap cache invalidation of `/api/v1/stats`.
    index('jobs_updated_at_idx').on(t.updatedAt),
    // Serves Queue (`archived_at IS NULL` by `created_at`) and history (archived by `created_at`).
    index('jobs_archived_created_idx').on(t.archivedAt, t.createdAt)
  ]
)
