import { posix } from 'node:path'
import { z } from 'zod'
import type { JobRow } from '../../main/database/repositories/job.repository'
import type { EventBus } from '../../main/events/event-bus'
import { mediaSummary } from '../../main/jobs/media-summary'
import { translationSummary } from '../../main/jobs/translation-summary'
import type { JobMemoryService } from '../../main/memory/job-memory.service'
import type { JobKind, JobStatus, JobStep } from '../../shared/ipc-contract'
import { FingerprintedCache } from './fingerprinted-cache'
import { defineReadRoute, ReadRouteRegistry } from './read-route-registry'

const JOB_STATUS_VALUES = [
  'queued',
  'running',
  'awaiting-confirmation',
  'completed',
  'completed-with-warnings',
  'failed',
  'cancelled',
  'interrupted'
] as const satisfies readonly JobStatus[]

const COMPLETED_STATUSES: ReadonlySet<JobStatus> = new Set(['completed', 'completed-with-warnings'])

export interface ApiV1Health {
  status: 'ok' | 'degraded'
  version: string
  database: 'ok' | 'error'
  busy: boolean
  uptimeSeconds: number
}

export interface ApiV1Stats {
  totalJobs: number
  activeJobs: number
  queuedJobs: number
  awaitingConfirmationJobs: number
  completedJobs: number
  failedJobs: number
  interruptedJobs: number
  cancelledJobs: number
  translatedLines: number
  cacheHits: number
  cacheMisses: number
  /** Percentage `0..100` (rounded to 1 decimal place); `0` when no cache lookups exist. */
  cacheHitRate: number
  memoryEntries: number
  totalCostUsd: number
  costIncomplete: boolean
}

export interface ApiV1JobItem {
  id: string
  kind: JobKind
  status: JobStatus
  step: JobStep | null
  source: string
  progressPercent: number
  linesDone: number
  linesTotal: number
  cacheHits: number
  costUsd: number
  model: string | null
  targetLang: string | null
  mediaTitle: string | null
  errorCode: string | null
  createdAt: string
  updatedAt: string
  startedAt: string | null
  finishedAt: string | null
}

export interface ApiV1JobsPage {
  total: number
  limit: number
  offset: number
  hasMore: boolean
  items: ApiV1JobItem[]
}

export interface ApiV1Deps {
  readonly version: string
  readonly jobs: {
    statsRows(): Promise<Pick<JobRow, 'status' | 'progress' | 'result' | 'archivedAt'>[]>
    /** Changes whenever a job is created, updated or removed; keys the `/stats` cache. */
    statsFingerprint(): Promise<string>
    listPage(opts: {
      limit: number
      offset: number
      status?: JobStatus
    }): Promise<{ total: number; rows: JobRow[] }>
    isBusy(): boolean
  }
  readonly memory: Pick<JobMemoryService, 'stats'>
  /** Job events (`jobs:progress`) drop the cached `/stats` snapshot at once. */
  readonly events?: Pick<EventBus, 'subscribe'>
  readonly dbPing: () => Promise<boolean>
  readonly startedAt?: number
  readonly now?: () => number
}

const jobsQuerySchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(20),
  offset: z.coerce.number().int().min(0).default(0),
  status: z.enum(JOB_STATUS_VALUES).optional()
})

function safeBasename(raw: unknown): string {
  if (typeof raw !== 'string' || !raw) return ''
  // Normalize Windows separators too so directory prefixes never leak across platforms.
  return posix.basename(raw.replace(/\\/g, '/'))
}

function round1(value: number): number {
  return Math.round(value * 10) / 10
}

function roundUsd(value: number): number {
  return Number(value.toFixed(6))
}

function clampPercent(value: number): number {
  return Math.max(0, Math.min(100, round1(value)))
}

function jobCostUsd(
  progress: JobRow['progress'] | null | undefined,
  result: JobRow['result'] | null | undefined
): number {
  const mainCost = result?.usage?.cost ?? progress?.cost ?? 0
  const retryCost = result?.lineRetry?.usage?.cost ?? 0
  return roundUsd(mainCost + retryCost)
}

function jobProgressPercent(
  row: Pick<JobRow, 'status' | 'progress' | 'result' | 'archivedAt'>
): number {
  if (COMPLETED_STATUSES.has(row.status)) return 100
  const t = row.progress?.translation
  if (t && t.total > 0) return clampPercent((t.done / t.total) * 100)
  if (typeof row.progress?.stepFraction === 'number') {
    return clampPercent(row.progress.stepFraction * 100)
  }
  return 0
}

function toJobItem(row: JobRow): ApiV1JobItem {
  const spec = row.spec as { source?: unknown } | null
  const translation = translationSummary(row.spec, row.artifacts)
  const media = mediaSummary(row.spec)
  const cache = row.result?.cache
  const t = row.progress?.translation
  const linesTotal = cache ? cache.hits + cache.misses : (t?.total ?? 0)
  const linesDone = cache
    ? Math.max(0, linesTotal - (row.result?.failedLines?.length ?? 0))
    : (t?.done ?? 0)
  const cacheHits = cache ? cache.hits : (t?.cached ?? 0)

  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    step: row.step ?? null,
    source: safeBasename(spec?.source),
    progressPercent: jobProgressPercent(row),
    linesDone,
    linesTotal,
    cacheHits,
    costUsd: jobCostUsd(row.progress, row.result),
    model: translation?.model ?? null,
    targetLang: translation?.targetLang ?? null,
    mediaTitle: media?.title ?? null,
    errorCode: row.error?.code ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    startedAt: row.startedAt?.toISOString() ?? null,
    finishedAt: row.finishedAt?.toISOString() ?? null
  }
}

type JobStatsSnapshot = Omit<ApiV1Stats, 'memoryEntries'>

/** Aggregates the lightweight job rows (status/progress/result) into the `/stats` job metrics. */
function aggregateJobStats(
  rows: Pick<JobRow, 'status' | 'progress' | 'result' | 'archivedAt'>[]
): JobStatsSnapshot {
  const stats: JobStatsSnapshot = {
    totalJobs: rows.length,
    activeJobs: 0,
    queuedJobs: 0,
    awaitingConfirmationJobs: 0,
    completedJobs: 0,
    failedJobs: 0,
    interruptedJobs: 0,
    cancelledJobs: 0,
    translatedLines: 0,
    cacheHits: 0,
    cacheMisses: 0,
    cacheHitRate: 0,
    totalCostUsd: 0,
    costIncomplete: false
  }

  let costSum = 0
  for (const r of rows) {
    // Archived jobs still feed cost, lines and outcome totals, but are never "current" state.
    const archived = r.archivedAt != null
    switch (r.status) {
      case 'running':
        if (!archived) stats.activeJobs++
        break
      case 'queued':
        if (!archived) stats.queuedJobs++
        break
      case 'awaiting-confirmation':
        if (!archived) stats.awaitingConfirmationJobs++
        break
      case 'completed':
      case 'completed-with-warnings':
        stats.completedJobs++
        break
      case 'failed':
        stats.failedJobs++
        break
      case 'interrupted':
        stats.interruptedJobs++
        break
      case 'cancelled':
        stats.cancelledJobs++
        break
    }

    const cache = r.result?.cache
    if (cache) {
      const lines = Math.max(0, cache.hits + cache.misses - (r.result?.failedLines?.length ?? 0))
      stats.translatedLines += lines
      if (!cache.skipped) {
        stats.cacheHits += cache.hits
        stats.cacheMisses += cache.misses
      }
    } else if (r.progress?.translation) {
      stats.translatedLines += r.progress.translation.done
    }

    costSum +=
      (r.result?.usage?.cost ?? r.progress?.cost ?? 0) + (r.result?.lineRetry?.usage?.cost ?? 0)
    if (r.result?.usage?.costIncomplete || r.result?.lineRetry?.usage?.costIncomplete) {
      stats.costIncomplete = true
    }
  }

  const totalCacheLookups = stats.cacheHits + stats.cacheMisses
  stats.cacheHitRate =
    totalCacheLookups > 0 ? round1((stats.cacheHits / totalCacheLookups) * 100) : 0
  stats.totalCostUsd = roundUsd(costSum)
  return stats
}

/**
 * Registers the versioned read-only dashboard endpoints under `/api/v1`.
 * To add new read-only routes later, append a `defineReadRoute(...)` entry here.
 */
export function createApiV1Routes(deps: ApiV1Deps): ReadRouteRegistry {
  const now = deps.now ?? Date.now
  const startedAt = deps.startedAt ?? now()

  // Polls hit the snapshot; only a changed `jobs` table (fingerprint) or a job event re-reads it.
  const jobStatsCache = new FingerprintedCache({
    fingerprint: () => deps.jobs.statsFingerprint(),
    compute: async () => aggregateJobStats(await deps.jobs.statsRows())
  })
  deps.events?.subscribe((event) => {
    if (event.channel === 'jobs:progress') jobStatsCache.invalidate()
  })

  return new ReadRouteRegistry([
    defineReadRoute({
      path: '/health',
      handle: async (): Promise<ApiV1Health> => {
        const dbOk = await deps.dbPing().catch(() => false)
        return {
          status: dbOk ? 'ok' : 'degraded',
          version: deps.version,
          database: dbOk ? 'ok' : 'error',
          busy: deps.jobs.isBusy(),
          uptimeSeconds: Math.max(0, Math.floor((now() - startedAt) / 1000))
        }
      }
    }),

    defineReadRoute({
      path: '/stats',
      handle: async (): Promise<ApiV1Stats> => {
        const [jobStats, memoryStats] = await Promise.all([
          jobStatsCache.get(),
          deps.memory.stats()
        ])
        return { ...jobStats, memoryEntries: memoryStats.rows }
      }
    }),

    defineReadRoute({
      path: '/jobs',
      query: jobsQuerySchema,
      handle: async ({ limit, offset, status }): Promise<ApiV1JobsPage> => {
        const { total, rows } = await deps.jobs.listPage({ limit, offset, status })
        const items = rows.map(toJobItem)
        return {
          total,
          limit,
          offset,
          hasMore: offset + items.length < total,
          items
        }
      }
    })
  ])
}
