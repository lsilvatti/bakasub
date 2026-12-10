import { runWithJob } from '../logging/job-context'
import { randomUUID } from 'node:crypto'
import { access, mkdir, readdir, rename, rm } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type {
  Job,
  JobCreateRequest,
  JobHistoryPage,
  JobHistoryRequest,
  JobLogExcerpt,
  JobMemoryMode,
  JobProgress,
  JobProgressEvent,
  JobPurgeRequest,
  JobPurgeResult,
  JobStatus,
  PreflightEstimate
} from '../../shared/ipc-contract'
import type { JobRepository, JobRow } from '../database/repositories/job.repository'
import { mediaSummary } from './media-summary'
import { translationSummary } from './translation-summary'
import { AppError } from '../errors'
import { TranslationCancelled } from '../llm/translate-document'
import { fileArtifact, isStepComplete, type Artifacts, type RepeatKeys } from './artifacts'
import type { RunHooks, RunOutcome } from './job-runner'
import { StepFailure } from './job-runner'
import {
  jobMemoryMode,
  resolveJobSpec,
  specInputPaths,
  type JobSpec,
  type PresetSource,
  type MediaLookupSource
} from './job-spec'
import { archivedArtifacts } from './archive'
import { cancelledLineRetryResult } from './line-retry'
import { createThrottle, type Throttle } from './throttle'
import { heldForWarmup, warmupLaneShare } from './warmup'

const TERMINAL: ReadonlySet<JobStatus> = new Set([
  'completed',
  'completed-with-warnings',
  'failed',
  'cancelled',
  'interrupted'
])
/** Queue "finished" statuses: terminal jobs requiring no action (failed/interrupted stay). */
const FINISHED: readonly JobStatus[] = ['completed', 'completed-with-warnings', 'cancelled']
const RETRYABLE: ReadonlySet<JobStatus> = new Set(['failed', 'cancelled', 'interrupted'])
const COMPLETED: ReadonlySet<JobStatus> = new Set(['completed', 'completed-with-warnings'])
/** Statuses whose jobs may still read their input files (active or retryable). */
const MAY_RUN: readonly JobStatus[] = [
  'queued',
  'running',
  'awaiting-confirmation',
  'failed',
  'cancelled',
  'interrupted'
]
const PROGRESS_THROTTLE_MS = 250
const WORKDIR_RETENTION_MS = 7 * 86_400_000
/** Jobs read and archived per transaction in `clearFinished`. */
const ARCHIVE_CHUNK = 100
/** IDs deleted per batch in age-based `purge`. */
const PURGE_CHUNK = 500

export interface JobRunnerLike {
  run(
    input: { spec: JobSpec; artifacts: Artifacts; workDir: string },
    hooks: RunHooks
  ): Promise<RunOutcome>
}

export interface JobManagerDeps {
  readonly repo: JobRepository
  readonly runner: JobRunnerLike
  readonly presets: PresetSource
  /** Optional TMDB context lookup requested by the UI and frozen into the job spec. */
  readonly media?: MediaLookupSource
  /** `userData/cache/jobs`. */
  readonly workRoot: string
  readonly concurrency: () => Promise<number> | number
  readonly emit: (event: JobProgressEvent) => void
  readonly log?: {
    info(m: string): void
    warn(m: string): void
    error(m: string, e?: unknown): void
  }
  readonly newId?: () => string
  readonly now?: () => number
  /**
   * Summary of job warnings and errors from logs, fetched after reaching a terminal state.
   * Failures or slowness do not affect the job.
   */
  readonly logExcerpt?: (jobId: string) => Promise<JobLogExcerpt>
  /** Batches with no jobs left (including archived) are removed during periodic GC. */
  readonly batches?: { deleteOrphans(): Promise<string[]> }
}

/** Estimate for a batch job awaiting confirmation (projection of `awaitingPreflights`). */
export interface AwaitingPreflight {
  readonly jobId: string
  readonly batchId: string
  /** `null` when no estimate is stored yet (or for legacy jobs). */
  readonly estimate: PreflightEstimate | null
  readonly repeats?: RepeatKeys
}

interface Running {
  readonly controller: AbortController
  readonly done: Promise<void>
  readonly throttle: Throttle<JobProgressEvent>
}

function toDto(r: JobRow): Job {
  const spec = r.spec as { source?: string }
  const media = mediaSummary(r.spec)
  const memory = jobMemoryMode(r.spec)
  const translation = translationSummary(r.spec, r.artifacts)
  return {
    id: r.id,
    kind: r.kind,
    batchId: r.batchId ?? null,
    status: r.status,
    step: r.step ?? null,
    source: spec.source ? basename(spec.source) : '',
    progress: r.progress,
    ...(media ? { media } : {}),
    ...(translation ? { translation } : {}),
    ...(memory ? { memory } : {}),
    result: r.result ?? null,
    error: r.error ?? null,
    attempt: r.attempt,
    createdAt: r.createdAt.toISOString(),
    updatedAt: r.updatedAt.toISOString(),
    startedAt: r.startedAt?.toISOString() ?? null,
    finishedAt: r.finishedAt?.toISOString() ?? null,
    ...(r.archivedAt ? { archivedAt: r.archivedAt.toISOString() } : {})
  }
}

/**
 * Clones artifacts without preflight repeat keys, which are only needed for batch totals while
 * awaiting confirmation (`batch-preflight.ts`) and store one entry per line sent to the LLM.
 */
function withoutRepeats(raw: unknown): Artifacts {
  const a = structuredClone((raw ?? {}) as Artifacts)
  if (a.preflight) delete a.preflight.repeats
  return a
}

/** Clones artifacts omitting the given steps so they re-run on the next attempt. */
function withoutSteps(raw: unknown, steps: readonly (keyof Artifacts)[]): Artifacts {
  const a = structuredClone((raw ?? {}) as Artifacts)
  for (const s of steps) delete a[s]
  return a
}

/**
 * For retries without changing `memory`: if translation did not finish, discard preflight so it
 * re-runs. Lines translated before the failure are already in Job Memory and actual cost only counts
 * the new attempt, making the old full estimate incomparable. Previously accepted estimates
 * (confirmed or auto-confirmed) skip re-confirmation via `preconfirmed`. Returns `null` if unchanged.
 */
async function reestimateUnfinished(raw: unknown): Promise<Artifacts | null> {
  const a = (raw ?? {}) as Artifacts
  if (!a.preflight || (await isStepComplete('translate', a))) return null
  const accepted = a.preflight.estimate.decision !== 'needs-confirmation'
  const next = withoutSteps(a, ['preflight', 'translate'])
  if (accepted) next.preconfirmed = true
  return next
}

/**
 * Keeps the workdir when translation left failed lines so `retryLines` can patch them.
 * Cleaned up by the 7-day retention sweep like any other terminal job.
 */
function keepsTranslation(kind: JobRow['kind'], result: Job['result']): boolean {
  return (kind === 'translate' || kind === 'pipeline') && (result?.failedLines?.length ?? 0) > 0
}

/** Archived jobs cannot resume because step artifacts and workdir were pruned (`archivedArtifacts`). */
function assertNotArchived(row: JobRow): void {
  if (row.archivedAt) throw new AppError('JOB_ARCHIVED', `Job ${row.id} is archived`)
}

function isCancellation(err: unknown): boolean {
  return (
    err instanceof TranslationCancelled || (err instanceof AppError && err.code === 'CANCELLED')
  )
}

/**
 * FIFO job queue with bounded concurrency, persisted state transitions, per-job
 * `AbortController` cancellation, step-level retries, and graceful shutdown that marks
 * unfinished jobs as `interrupted`. See `docs/jobs.md`.
 */
export class JobManager {
  private readonly running = new Map<string, Running>()
  private pumping: Promise<void> = Promise.resolve()
  private disposed = false
  /**
   * Set once shutdown stops waiting (`dispose` finished or timed out) and the DB may close at any
   * moment. Late job callbacks (e.g., woken by sidecar kills) must not read, write, or emit;
   * the next boot reconciles any remaining `running` rows.
   */
  private sealed = false
  /** Per-job write queue tail ensuring all DB writes for a job execute in strict order. */
  private readonly writeTails = new Map<string, Promise<void>>()
  /** Latest pending progress snapshot per job (coalesced so only the newest is persisted). */
  private readonly progressSlots = new Map<string, JobProgress>()
  private readonly log: NonNullable<JobManagerDeps['log']>
  private readonly newId: () => string
  private readonly now: () => number

  constructor(private readonly deps: JobManagerDeps) {
    const noop = (): void => undefined
    this.log = deps.log ?? { info: noop, warn: noop, error: noop }
    this.newId = deps.newId ?? randomUUID
    this.now = deps.now ?? Date.now
  }

  /** Recovers interrupted jobs, runs garbage collection, and starts draining the queue. */
  async init(): Promise<void> {
    const n = await this.deps.repo.markInterrupted()
    if (n) this.log.warn(`${n} job(s) were interrupted by the last shutdown`)
    await mkdir(this.deps.workRoot, { recursive: true })
    await this.collectGarbage()
    this.pump()
  }

  /**
   * Removes orphaned, expired, or archived job workdirs and empty batches.
   * Called on boot and during periodic maintenance (`maintenance/periodic-maintenance.ts`) when idle.
   */
  async collectGarbage(): Promise<void> {
    if (this.disposed) return
    await this.collectWorkDirs()
    await this.deleteOrphanBatches()
  }

  async create(request: JobCreateRequest): Promise<Job> {
    if (this.disposed) throw new AppError('CANCELLED', 'Shutting down')
    const spec = await resolveJobSpec(request, this.deps.presets, this.deps.media)
    const row = await this.deps.repo.insert({
      id: this.newId(),
      kind: spec.kind,
      spec,
      status: 'queued'
    })
    this.pump()
    return toDto(row)
  }

  async list(): Promise<Job[]> {
    return (await this.deps.repo.list()).map(toDto)
  }

  /** Paginated history of terminal jobs, both archived and still in the queue (see `JobRepository.historyPage`). */
  async history(req: JobHistoryRequest): Promise<JobHistoryPage> {
    const { total, rows } = await this.deps.repo.historyPage({
      limit: req.limit,
      offset: req.offset,
      statuses: req.status ? [req.status] : [...TERMINAL],
      ...(req.from ? { from: new Date(req.from) } : {}),
      ...(req.to ? { to: new Date(req.to) } : {}),
      ...(req.query ? { query: req.query } : {})
    })
    const items = rows.map(toDto)
    return { total, items, hasMore: req.offset + items.length < total }
  }

  /**
   * Permanently deletes job rows and leftover workdirs. By ID: any terminal job (archived or queued
   * history); active jobs are rejected. By age: only jobs archived more than N days ago.
   * Intentionally removes their cost from `/api/v1/stats`; emptied batches are removed by periodic GC.
   */
  async purge(req: JobPurgeRequest): Promise<JobPurgeResult> {
    if ('id' in req) {
      const row = await this.row(req.id)
      if (!TERMINAL.has(row.status) || this.running.has(row.id))
        throw new AppError('JOB_INVALID_STATE', `Job ${row.id} is ${row.status}`)
      return { deleted: (await this.deletePermanently([row.id])).length }
    }
    const cutoff = new Date(this.now() - req.olderThanDays * 86_400_000)
    const ids = (await this.deps.repo.archivedIdsBefore(cutoff)).filter(
      (id) => !this.running.has(id)
    )
    let deleted = 0
    for (let i = 0; i < ids.length; i += PURGE_CHUNK)
      deleted += (await this.deletePermanently(ids.slice(i, i + PURGE_CHUNK))).length
    return { deleted }
  }

  /** Deletes terminal DB rows first, then workdirs, so nothing can reference a removed directory. */
  private async deletePermanently(ids: readonly string[]): Promise<string[]> {
    const deleted = await this.deps.repo.deleteTerminal(ids, [...TERMINAL])
    await Promise.allSettled(
      deleted.map((id) => rm(this.workDir(id), { recursive: true, force: true }))
    )
    return deleted
  }

  /** Returns all jobs in a batch without the `list()` cap (batches can hold up to 2,000 files). */
  async listByBatch(batchId: string): Promise<Job[]> {
    return (await this.deps.repo.byBatch(batchId)).map(toDto)
  }

  /**
   * Fetches estimates and artifact repeat keys for `awaiting-confirmation` jobs in the given batches
   * via a single lightweight projection, avoiding N+1 queries for batch totals.
   */
  async awaitingPreflights(batchIds: readonly string[]): Promise<AwaitingPreflight[]> {
    return (await this.deps.repo.awaitingPreflights(batchIds)).map((r) => ({
      jobId: r.id,
      batchId: r.batchId,
      estimate: (r.estimate as PreflightEstimate | null) ?? null,
      ...(r.repeats ? { repeats: r.repeats as RepeatKeys } : {})
    }))
  }

  /** Lightweight columns across all jobs for read-only API metrics. */
  statsRows(): Promise<Pick<JobRow, 'status' | 'progress' | 'result' | 'archivedAt'>[]> {
    return this.deps.repo.statsRows()
  }

  /** Changes whenever any job is created, updated, or deleted (see `JobRepository`). */
  statsFingerprint(): Promise<string> {
    return this.deps.repo.statsFingerprint()
  }

  /** Paginated recent jobs (avoids exposing repository internals to the HTTP layer). */
  listPage(opts: {
    limit: number
    offset: number
    status?: JobStatus
  }): Promise<{ total: number; rows: JobRow[] }> {
    return this.deps.repo.listPage(opts)
  }

  async get(id: string): Promise<Job> {
    return toDto(await this.row(id))
  }

  async cancel(id: string): Promise<Job> {
    const row = await this.row(id)
    const run = this.running.get(id)
    if (run) {
      run.controller.abort()
      await run.done
    } else if (row.status === 'queued' || row.status === 'awaiting-confirmation') {
      if (await this.restoreLineRetry(id, undefined)) return this.get(id)
      await this.deps.repo.update(id, {
        status: 'cancelled',
        finishedAt: new Date(this.now()),
        ...(row.status === 'awaiting-confirmation'
          ? { artifacts: withoutRepeats(row.artifacts) as Record<string, unknown> }
          : {})
      })
      this.emitNow(id, 'cancelled', row.progress)
      // Cancelling the first file of a cache warmup group unblocks its siblings (`warmup.ts`).
      this.pump()
    } else throw new AppError('JOB_INVALID_STATE', `Job ${id} is ${row.status}`)
    return this.get(id)
  }

  /** Transitions `awaiting-confirmation` back to `queued` with the preflight marked confirmed. */
  async confirm(id: string): Promise<Job> {
    const row = await this.row(id)
    if (row.status !== 'awaiting-confirmation')
      throw new AppError('JOB_INVALID_STATE', `Job ${id} is ${row.status}`)
    await this.markConfirmed(row)
    this.pump()
    return this.get(id)
  }

  /**
   * Confirms multiple batch jobs before pumping the queue so a sibling cannot start before the
   * first file in its cache group is re-queued (preserving warmup ordering). Non-awaiting jobs are skipped.
   */
  async confirmMany(ids: readonly string[]): Promise<void> {
    for (const id of ids) {
      const row = await this.deps.repo.get(id)
      if (row?.status === 'awaiting-confirmation') await this.markConfirmed(row)
    }
    this.pump()
  }

  private async markConfirmed(row: JobRow): Promise<void> {
    const artifacts = withoutRepeats(row.artifacts)
    if (artifacts.preflight) artifacts.preflight.estimate.decision = 'confirmed'
    await this.deps.repo.update(row.id, {
      status: 'queued',
      artifacts: artifacts as Record<string, unknown>
    })
  }

  /**
   * Dismisses term consistency suggestions on a terminal job (idempotent).
   * Leaves the preset untouched; a retry generates a fresh report without the flag.
   */
  async dismissConsistency(id: string): Promise<Job> {
    const row = await this.row(id)
    if (!TERMINAL.has(row.status) || this.running.has(id) || !row.result?.consistency)
      throw new AppError('JOB_INVALID_STATE', `Job ${id} is ${row.status}`)
    if (!row.result.consistencyDismissed)
      await this.deps.repo.update(id, { result: { ...row.result, consistencyDismissed: true } })
    return this.get(id)
  }

  /** Stored preflight estimate and full coverage report. */
  async preflight(id: string): Promise<Artifacts['preflight'] | null> {
    const row = await this.row(id)
    return (row.artifacts as Artifacts).preflight ?? null
  }

  /**
   * Re-queues a job from its first incomplete step. Omitting `memory` keeps the original setting;
   * changing it discards preflight and translation (keeping probe/extract). Unfinished translations
   * also re-run preflight (`reestimateUnfinished`).
   */
  async retry(id: string, memory?: JobMemoryMode): Promise<Job> {
    const row = await this.row(id)
    assertNotArchived(row)
    if (!RETRYABLE.has(row.status) || this.running.has(id))
      throw new AppError('JOB_INVALID_STATE', `Job ${id} is ${row.status}`)
    await this.requeue(row, memory)
    this.pump()
    return this.get(id)
  }

  /**
   * Retries multiple batch jobs with their original memory settings before pumping the queue,
   * matching `confirmMany` so cache warmup sees all siblings. Skips non-retryable jobs and
   * returns the re-queued IDs.
   */
  async retryMany(ids: readonly string[]): Promise<string[]> {
    const requeued: string[] = []
    for (const id of ids) {
      const row = await this.deps.repo.get(id)
      if (!row || row.archivedAt || !RETRYABLE.has(row.status) || this.running.has(id)) continue
      await this.requeue(row)
      requeued.push(id)
    }
    this.pump()
    return requeued
  }

  private async requeue(row: JobRow, memory?: JobMemoryMode): Promise<void> {
    const change = this.memoryChange(row, memory)
    const artifacts = change
      ? withoutSteps(row.artifacts, ['preflight', 'translate'])
      : await reestimateUnfinished(row.artifacts)
    await this.deps.repo.update(row.id, {
      ...(change ? { spec: change.spec } : {}),
      ...(artifacts ? { artifacts: artifacts as Record<string, unknown> } : {}),
      status: 'queued',
      attempt: row.attempt + 1,
      error: null,
      result: null,
      finishedAt: null,
      progress: { step: null }
    })
  }

  /**
   * Re-translates a completed job's file without cache by creating a new standalone job with the
   * frozen spec and `memory: 'skip'`, replacing any still-existing outputs in place (`artifacts.replace`).
   * Goes through normal preflight confirmation since the full file is re-billed.
   */
  async retranslate(id: string): Promise<Job> {
    if (this.disposed) throw new AppError('CANCELLED', 'Shutting down')
    const row = await this.row(id)
    assertNotArchived(row)
    if (!COMPLETED.has(row.status) || this.running.has(id))
      throw new AppError('JOB_INVALID_STATE', `Job ${id} is ${row.status}`)
    const spec = row.spec as JobSpec
    if (spec.kind !== 'translate' && spec.kind !== 'pipeline')
      throw new AppError('INVALID_INPUT', `Job ${id} (${row.kind}) does not translate`)
    const artifacts = (row.artifacts ?? {}) as Artifacts
    const replace = {
      ...((await exists(row.result?.subtitle)) ? { subtitle: row.result!.subtitle! } : {}),
      ...((await exists(artifacts.mux?.output)) ? { mkv: artifacts.mux!.output } : {})
    }
    const next = await this.deps.repo.insert({
      id: this.newId(),
      kind: spec.kind,
      spec: { ...spec, memory: 'skip', deferConfirmToBatch: false } as JobSpec,
      status: 'queued',
      ...(Object.keys(replace).length ? { artifacts: { replace } } : {})
    })
    this.pump()
    return toDto(next)
  }

  /**
   * Retries only untranslated lines using the previous translation as `patch.base`.
   * Re-runs preflight and translation scoped to those lines, always pausing for confirmation,
   * and replaces previous outputs in place. Cancelling restores the prior result (`restoreLineRetry`).
   */
  async retryLines(id: string, model?: string): Promise<Job> {
    const row = await this.row(id)
    assertNotArchived(row)
    const failed = row.result?.failedLines ?? []
    if (row.status !== 'completed-with-warnings' || this.running.has(id) || !failed.length)
      throw new AppError('JOB_INVALID_STATE', `Job ${id} is ${row.status}`)
    const spec = row.spec as JobSpec
    if (spec.kind !== 'translate' && spec.kind !== 'pipeline')
      throw new AppError('INVALID_INPUT', `Job ${id} (${row.kind}) does not translate`)
    const artifacts = (row.artifacts ?? {}) as Artifacts
    const translated = artifacts.translate
    if (!translated || !(await isStepComplete('translate', artifacts)))
      throw new AppError('JOB_INVALID_STATE', `Job ${id} no longer keeps its translation`)

    // Move the base file out of the path where the new translation will be written.
    const basePath = join(this.workDir(id), `patch-base.${translated.file.format}`)
    await rename(translated.file.path, basePath)
    const base = { ...(await fileArtifact(basePath)), format: translated.file.format }
    const previous: Omit<Artifacts, 'patch'> = {
      ...artifacts,
      translate: { ...translated, file: base }
    }
    delete (previous as Artifacts).patch
    const next = withoutSteps(previous, ['preflight', 'translate', 'write', 'mux'])
    delete next.preconfirmed
    next.reestimate = true
    next.patch = {
      base,
      cueIds: [...new Set(failed.map((f) => f.cueId))],
      previous: {
        status: 'completed-with-warnings',
        result: row.result!,
        artifacts: previous,
        ...(artifacts.write?.outputs[0] && row.result?.subtitle
          ? { subtitle: row.result.subtitle }
          : {}),
        ...(artifacts.mux ? { mkv: artifacts.mux.output } : {})
      }
    }
    const modelSpec = model ? this.modelChange(row, model)?.spec : undefined
    // The batch has already finished; confirm this retry individually rather than deferring to the batch.
    const nextSpec = { ...(modelSpec ?? spec), deferConfirmToBatch: false } as JobSpec
    await this.deps.repo.update(id, {
      spec: nextSpec,
      artifacts: next as Record<string, unknown>,
      status: 'queued',
      attempt: row.attempt + 1,
      error: null,
      finishedAt: null,
      progress: { step: null }
    })
    this.pump()
    return this.get(id)
  }

  /**
   * Restores the previous result and artifacts after a cancelled line retry (published files are
   * untouched), accumulating any spend into `lineRetry`. Returns `false` if not in a line retry.
   */
  private async restoreLineRetry(
    id: string,
    spent: NonNullable<Job['result']>['usage']
  ): Promise<boolean> {
    const row = await this.row(id)
    const patch = (row.artifacts as Artifacts | null)?.patch
    if (!patch) return false
    const progress: JobProgress = { step: null }
    await this.deps.repo.update(id, {
      status: patch.previous.status,
      step: null,
      progress,
      artifacts: patch.previous.artifacts as Record<string, unknown>,
      result: cancelledLineRetryResult(patch, spent),
      error: null,
      finishedAt: new Date(this.now())
    })
    this.running.get(id)?.throttle.cancel()
    this.emitNow(id, patch.previous.status, progress, { restored: true })
    return true
  }

  /** Changes `memory` during preflight review (`awaiting-confirmation`) and triggers re-estimation. */
  async setMemory(id: string, memory: JobMemoryMode): Promise<Job> {
    const row = await this.reviewRow(id)
    return this.reestimate(id, this.memoryChange(row, memory))
  }

  /** Changes the frozen model during preflight review (`awaiting-confirmation`) and triggers re-estimation. */
  async setModel(id: string, model: string): Promise<Job> {
    const row = await this.reviewRow(id)
    return this.reestimate(id, this.modelChange(row, model))
  }

  private async reviewRow(id: string): Promise<JobRow> {
    const row = await this.row(id)
    if (row.status !== 'awaiting-confirmation' || this.running.has(id))
      throw new AppError('JOB_INVALID_STATE', `Job ${id} is ${row.status}`)
    return row
  }

  /** Re-runs only preflight with the updated spec, pausing again for confirmation (`reestimate`). */
  private async reestimate(id: string, change: { spec: JobSpec } | null): Promise<Job> {
    if (!change) return this.get(id)
    const row = await this.row(id)
    const artifacts = withoutSteps(row.artifacts, ['preflight', 'translate'])
    artifacts.reestimate = true
    await this.deps.repo.update(id, {
      spec: change.spec,
      artifacts: artifacts as Record<string, unknown>,
      status: 'queued',
      result: null,
      progress: { step: null }
    })
    this.pump()
    return this.get(id)
  }

  /** Returns an updated spec if the model changed, or `null` if unchanged. Translation jobs only. */
  private modelChange(row: JobRow, model: string): { spec: JobSpec } | null {
    const spec = row.spec as JobSpec
    if (spec.kind !== 'translate' && spec.kind !== 'pipeline')
      throw new AppError('INVALID_INPUT', `Job ${row.id} (${row.kind}) does not translate`)
    if (spec.preset.model === model) return null
    return { spec: { ...spec, preset: { ...spec.preset, model } } }
  }

  /** Returns an updated spec if `memory` changed, or `null` if unchanged. Translation jobs only. */
  private memoryChange(row: JobRow, memory: JobMemoryMode | undefined): { spec: JobSpec } | null {
    if (memory === undefined) return null
    const current = jobMemoryMode(row.spec)
    if (!current)
      throw new AppError('INVALID_INPUT', `Job ${row.id} (${row.kind}) does not translate`)
    if (current === memory) return null
    return { spec: { ...(row.spec as JobSpec & { memory?: JobMemoryMode }), memory } as JobSpec }
  }

  /**
   * Archives a terminal job out of the queue while preserving its record for stats and batch history:
   * deletes the workdir, prunes artifacts to what `JobDetail` needs (`archivedArtifacts`), and sets
   * `archived_at`. Idempotent if already archived.
   */
  async remove(id: string): Promise<void> {
    const row = await this.row(id)
    if (row.archivedAt) return
    if (!TERMINAL.has(row.status) || this.running.has(id))
      throw new AppError('JOB_INVALID_STATE', `Job ${id} is ${row.status}`)
    await rm(this.workDir(id), { recursive: true, force: true })
    await this.archive([row])
  }

  /**
   * Archives all finished/cancelled jobs in chunks (`ARCHIVE_CHUNK`) to bound memory usage on large
   * batches. Any workdir deletion failures are cleaned up later by `collectWorkDirs`.
   */
  async clearFinished(): Promise<string[]> {
    const ids = (await this.deps.repo.idsByStatus(FINISHED)).filter((id) => !this.running.has(id))
    const archived: string[] = []
    for (let i = 0; i < ids.length; i += ARCHIVE_CHUNK) {
      const rows = await this.deps.repo.rowsByIds(ids.slice(i, i + ARCHIVE_CHUNK))
      const done = await this.archive(rows)
      archived.push(...done)
      await Promise.allSettled(
        done.map((id) => rm(this.workDir(id), { recursive: true, force: true }))
      )
    }
    return archived
  }

  /** Archives in one transaction, guarding that rows are still terminal (see `JobRepository.archiveMany`). */
  private archive(rows: readonly JobRow[]): Promise<string[]> {
    return this.deps.repo.archiveMany(
      rows.map((r) => ({
        id: r.id,
        artifacts: archivedArtifacts(r.spec, r.artifacts) as Record<string, unknown>
      })),
      [...TERMINAL]
    )
  }

  /** Wakes the queue after jobs are inserted externally (e.g., batch creation) or concurrency increases. */
  kick(): void {
    if (!this.disposed) this.pump()
  }

  /** Whether any job is currently running (used to block Job Memory pruning). */
  isBusy(): boolean {
    return this.running.size > 0
  }

  /**
   * Real input file paths referenced by any job that may still run (including retries),
   * so input caches (e.g., `cache/opensubtitles`) do not evict them.
   */
  async inputsInUse(): Promise<Set<string>> {
    const specs = await this.deps.repo.specsByStatus(MAY_RUN)
    return new Set(specs.flatMap(specInputPaths))
  }

  async isPresetInUse(presetId: string): Promise<boolean> {
    const active = await this.deps.repo.active()
    return active.some((r) => (r.spec as { preset?: { id: string } }).preset?.id === presetId)
  }

  /**
   * Aborts running jobs, waits up to `timeoutMs`, and marks any remaining as `interrupted`.
   * Seals the manager on return so late callbacks cannot touch the database.
   */
  async dispose(timeoutMs = 5000): Promise<void> {
    if (this.disposed) return this.disposing
    this.disposed = true
    this.disposing = this.shutdown(timeoutMs)
    return this.disposing
  }

  private disposing: Promise<void> = Promise.resolve()

  private async shutdown(timeoutMs: number): Promise<void> {
    let timedOut = false
    const deadline = new Promise<void>((resolve) =>
      setTimeout(() => {
        timedOut = true
        resolve()
      }, timeoutMs).unref()
    )
    for (const r of this.running.values()) r.controller.abort()
    // An in-flight `fill()` may be awaiting I/O inside `start()`. `start()` re-checks `disposed`
    // before `runner.run()`, so the pump settles without starting new work; anything that passed
    // that check before `disposed` is now in `running` and gets aborted below.
    await Promise.race([this.pumping, deadline])
    for (const r of this.running.values()) r.controller.abort()
    await Promise.race([
      Promise.allSettled([...this.running.values()].map((r) => r.done)),
      deadline
    ])
    await Promise.race([Promise.allSettled([...this.excerpts]), deadline])
    if (timedOut) this.log.warn(`shutdown: ${this.running.size} job(s) did not stop in time`)
    // Ignore late callbacks from this point on; only the loop below may write.
    this.sealed = true
    for (const id of this.running.keys()) {
      // Do not overwrite a job that already recorded its final state right at the deadline.
      const row = await this.deps.repo.get(id).catch(() => null)
      if (row?.status !== 'running') continue
      await this.deps.repo.update(id, { status: 'interrupted' }).catch(() => undefined)
    }
  }

  // ---------------------------------------------------------------------------

  /** Serializes queue fills so concurrent `create` calls cannot start the same job twice. */
  private pump(): void {
    this.pumping = this.pumping
      .then(() => this.fill())
      .catch((err) => this.log.error('job queue pump failed', err))
  }

  private async fill(): Promise<void> {
    if (this.disposed) return
    const limit = await this.deps.concurrency()
    if (this.disposed || this.running.size >= limit) return
    // Memoize warmup holds per batch for this fill pass (`warmup.ts`).
    const held = new Map<string, Promise<Set<string>>>()
    for (const row of await this.deps.repo.queued()) {
      if (this.disposed || this.running.size >= limit) break
      if (this.running.has(row.id)) continue
      // Stay queued if waiting on the cache group's first file and preflight is already done.
      // Without preflight, run up to translation (needed for batch totals) and then `hold`.
      if (row.batchId && (row.artifacts as Artifacts | null)?.preflight) {
        const batchId = row.batchId
        if (!held.has(batchId))
          held.set(batchId, this.deps.repo.warmupRowsByBatch(batchId).then(heldForWarmup))
        if ((await held.get(batchId)!).has(row.id)) continue
      }
      await this.start(row)
    }
  }

  /** Whether this job must wait for its cache group's first file before translating (`warmup.ts`). */
  private async isHeld(id: string): Promise<boolean> {
    const row = await this.deps.repo.get(id)
    if (!row?.batchId) return false
    return heldForWarmup(await this.deps.repo.warmupRowsByBatch(row.batchId)).has(id)
  }

  /** Queue slots this job's translation may use (> 1 only for the first file of a group with waiting siblings). */
  private async laneShare(id: string): Promise<number> {
    const row = await this.deps.repo.get(id)
    if (!row?.batchId) return 1
    const share = warmupLaneShare(
      row,
      await this.deps.repo.warmupRowsByBatch(row.batchId),
      await this.deps.concurrency()
    )
    if (share > 1)
      this.log.info(`warm-up: first file of its cache group, ${share} queue slots for translation`)
    return share
  }

  private async start(row: JobRow): Promise<void> {
    const id = row.id
    const controller = new AbortController()
    const throttle = createThrottle<JobProgressEvent>(PROGRESS_THROTTLE_MS, this.deps.emit)
    const workDir = this.workDir(id)
    await mkdir(workDir, { recursive: true })
    // `dispose()` may have been called during `mkdir`; leave the job queued.
    if (this.disposed) return
    await this.deps.repo.update(id, {
      status: 'running',
      step: null,
      startedAt: new Date(this.now()),
      error: null
    })
    if (this.disposed) {
      // Never started running: revert to queued (`dispose` awaits the pump, so the DB is still open).
      if (!this.sealed)
        await this.deps.repo
          .update(id, { status: 'queued', startedAt: null })
          .catch(() => undefined)
      return
    }

    let progress: JobProgress = { step: null }
    let lastChunk = -1
    let translated = false
    const hooks: RunHooks = {
      signal: controller.signal,
      onStep: async (step) => {
        progress = { step }
        await this.persist(id, { step, progress }, { whileRunning: true })
      },
      onArtifacts: async (artifacts) => {
        await this.persist(
          id,
          { artifacts: artifacts as Record<string, unknown> },
          { whileRunning: true }
        )
        // Translation persisted (cache warmed): unblock waiting group siblings without waiting for write/mux.
        if (row.batchId && artifacts.translate && !translated) {
          translated = true
          this.pump()
        }
      },
      holdBeforeTranslate: () => this.isHeld(id),
      laneShare: () => this.laneShare(id),
      onProgress: (p) => {
        progress = p
        if (this.sealed) return
        throttle.push({ id, status: 'running', progress: p })
        // Persist once per translated chunk rather than every event; IPC progress events are ephemeral.
        const done = p.translation?.done ?? -1
        if (done !== lastChunk && p.translation) {
          lastChunk = done
          this.queueProgress(id, p)
        }
      }
    }

    // Propagate job ID via AsyncLocalStorage so LLM, sidecars, and CLI stderr logs tag it automatically.
    const done = runWithJob(id, () =>
      this.deps.runner.run(
        { spec: row.spec as JobSpec, artifacts: row.artifacts as Artifacts, workDir },
        hooks
      )
    )
      // The callbacks are attached outside `runWithJob`: run them inside it too, so the outcome
      // lines (`job … failed`) are filed under the job like the rest of its log.
      .then(
        (outcome) =>
          runWithJob(id, () =>
            this.sealed
              ? this.lateOutcome(id, outcome.status)
              : outcome.status === 'awaiting-confirmation'
                ? this.pause(id, progress, outcome.result)
                : outcome.status === 'held'
                  ? this.hold(id)
                  : this.finish(id, outcome.status, progress, {
                      result: outcome.result,
                      keepWorkDir: keepsTranslation(row.kind, outcome.result)
                    })
          ),
        (err) =>
          runWithJob(id, () =>
            this.sealed
              ? this.lateOutcome(id, 'failed')
              : this.fail(id, err, progress, controller.signal.aborted)
          )
      )
      .catch((err) => this.log.error(`job ${id} bookkeeping failed`, err))
      .finally(() => {
        throttle.cancel()
        this.progressSlots.delete(id)
        this.running.delete(id)
        this.pump()
      })
    this.running.set(id, { controller, done, throttle })
  }

  /** Pauses before translation: non-terminal, no `finishedAt`, preserves the workdir. */
  private async pause(id: string, progress: JobProgress, result: Job['result']): Promise<void> {
    const p: JobProgress = { ...progress, step: 'preflight' }
    if (
      !(await this.persist(id, {
        status: 'awaiting-confirmation',
        step: 'preflight',
        progress: p,
        result
      }))
    )
      return
    this.running.get(id)?.throttle.cancel()
    this.emitNow(id, 'awaiting-confirmation', p)
  }

  /** Warmup hold: returns the job to `queued` with prior steps saved until `fill` sees it unblocked. */
  private async hold(id: string): Promise<void> {
    const progress: JobProgress = { step: null }
    if (!(await this.persist(id, { status: 'queued', step: null, progress, startedAt: null })))
      return
    this.running.get(id)?.throttle.cancel()
    this.emitNow(id, 'queued', progress)
  }

  private async fail(
    id: string,
    err: unknown,
    progress: JobProgress,
    aborted: boolean
  ): Promise<void> {
    const failure = err instanceof StepFailure ? err : null
    const cause = failure ? failure.cause : err
    const partial = failure?.partial ?? null
    const patch = ((await this.deps.repo.get(id))?.artifacts as Artifacts | null)?.patch
    if (this.sealed) return this.lateOutcome(id, 'failed')
    if (aborted || isCancellation(cause)) {
      // User-cancelled line retry: restore the job to its prior completed state.
      if (patch && !this.disposed && (await this.restoreLineRetry(id, partial?.usage))) return
      // Shutdown interrupts rather than cancels, keeping the job resumable.
      const status: JobStatus = this.disposed ? 'interrupted' : 'cancelled'
      await this.finish(id, status, progress, {
        // Interrupted line retry: previous outputs are untouched, so keep the prior result with accrued spend.
        result: patch ? cancelledLineRetryResult(patch, partial?.usage) : partial,
        step: failure?.step ?? null,
        keepWorkDir: status === 'interrupted' || !!patch
      })
      return
    }
    const error =
      cause instanceof AppError
        ? { code: cause.code, message: cause.message }
        : { code: 'INTERNAL', message: cause instanceof Error ? cause.message : String(cause) }
    if (!(cause instanceof AppError)) this.log.error(`job ${id} failed unexpectedly`, cause)
    else this.log.warn(`job ${id} failed: ${error.code} ${error.message}`)
    await this.finish(id, 'failed', progress, {
      // Failed line retry: previous outputs remain intact and `jobs:retry` can resume.
      result: patch ? cancelledLineRetryResult(patch, partial?.usage) : partial,
      error,
      step: failure?.step ?? null,
      keepWorkDir: true
    })
  }

  private async finish(
    id: string,
    status: JobStatus,
    progress: JobProgress,
    extra: {
      result?: Job['result']
      error?: Job['error']
      step?: Job['step']
      keepWorkDir?: boolean
    }
  ): Promise<void> {
    // Rate-limit/backoff waiting state must not outlive job completion.
    const finalProgress: JobProgress = { ...progress, step: extra.step ?? null }
    delete finalProgress.waiting
    // Clean up before persisting terminal status so observers of `completed` never see the workdir.
    if (!extra.keepWorkDir) await rm(this.workDir(id), { recursive: true, force: true })
    const written = await this.persist(id, {
      status,
      step: extra.step ?? null,
      progress: finalProgress,
      result: extra.result ?? null,
      error: extra.error ?? null,
      finishedAt: new Date(this.now())
    })
    if (!written) return
    this.running.get(id)?.throttle.cancel()
    this.emitNow(id, status, finalProgress)
    this.trackExcerpt(this.attachLogExcerpt(id))
  }

  private readonly excerpts = new Set<Promise<void>>()

  private trackExcerpt(p: Promise<void>): void {
    this.excerpts.add(p)
    void p.then(() => this.excerpts.delete(p))
  }

  /**
   * Attaches a log warning/error excerpt to the job result after terminal publication.
   * Best-effort (never throws) and skips writing if a retry has already moved the job out of terminal state.
   */
  private async attachLogExcerpt(id: string): Promise<void> {
    const collect = this.deps.logExcerpt
    if (!collect) return
    try {
      const excerpt = await collect(id)
      await this.enqueueWrite(id, async () => {
        if (this.sealed) return
        const row = await this.deps.repo.get(id)
        if (!row || !TERMINAL.has(row.status)) return
        const base = row.result ?? { outputs: [], warnings: [] }
        await this.deps.repo.update(id, { result: { ...base, logExcerpt: excerpt } })
      })
    } catch (err) {
      this.log.warn(`job ${id}: could not store the log summary: ${String(err)}`)
    }
  }

  /** Job creation timestamp (lower bound for log scanning), or `null` if not found. */
  async createdAt(id: string): Promise<Date | null> {
    return (await this.deps.repo.get(id))?.createdAt ?? null
  }

  /**
   * Serializes a DB write onto the job's write queue (strictly ordered after pending progress).
   * Returns `false` without writing once `sealed` so callers skip publishing state.
   * `whileRunning` guards non-transition updates with `status = 'running'`; transitions (`pause`,
   * `hold`, `finish`) write unconditionally.
   */
  private async persist(
    id: string,
    patch: Parameters<JobRepository['update']>[1],
    opts: { whileRunning?: boolean } = {}
  ): Promise<boolean> {
    if (this.sealed) return false
    return this.enqueueWrite(id, async () => {
      // Shutdown may seal while this write was waiting in the queue.
      if (this.sealed) return false
      if (opts.whileRunning) await this.deps.repo.updateWhileRunning(id, patch)
      else await this.deps.repo.update(id, patch)
      return true
    })
  }

  /**
   * Fire-and-forget chunk progress persistence. Coalesces rapid updates so only the latest snapshot
   * is written, guarded by `status = 'running'`.
   */
  private queueProgress(id: string, progress: JobProgress): void {
    const queued = this.progressSlots.has(id)
    this.progressSlots.set(id, progress)
    if (queued) return
    void this.enqueueWrite(id, async () => {
      const latest = this.progressSlots.get(id)
      this.progressSlots.delete(id)
      if (!latest || this.sealed) return
      await this.deps.repo.updateWhileRunning(id, { progress: latest })
    }).catch(() => undefined)
  }

  /** Runs `write` after all queued writes for this job; errors do not stall subsequent writes. */
  private enqueueWrite<T>(id: string, write: () => Promise<T>): Promise<T> {
    const run = (this.writeTails.get(id) ?? Promise.resolve()).then(write)
    const tail = run.then(
      () => undefined,
      () => undefined
    )
    this.writeTails.set(id, tail)
    void tail.then(() => {
      if (this.writeTails.get(id) === tail) this.writeTails.delete(id)
    })
    return run
  }

  /** Logs outcomes arriving after shutdown sealed; the next boot reconciles the row. */
  private lateOutcome(id: string, status: string): void {
    this.log.info(`job ${id} settled (${status}) after shutdown; state left for next boot`)
  }

  private emitNow(
    id: string,
    status: JobStatus,
    progress: JobProgress,
    extra?: { restored?: true }
  ): void {
    this.deps.emit({ id, status, progress, ...(extra?.restored ? { restored: true } : {}) })
  }

  private async row(id: string): Promise<JobRow> {
    const row = await this.deps.repo.get(id)
    if (!row) throw new AppError('JOB_NOT_FOUND', `Job ${id} not found`)
    return row
  }

  private workDir(id: string): string {
    return join(this.deps.workRoot, id)
  }

  private async deleteOrphanBatches(): Promise<void> {
    const removed = (await this.deps.batches?.deleteOrphans()) ?? []
    if (removed.length) this.log.info(`removed ${removed.length} batch(es) with no jobs left`)
  }

  /** Removes workdirs for missing/archived jobs and terminal jobs finished over 7 days ago. */
  private async collectWorkDirs(): Promise<void> {
    const entries = await readdir(this.deps.workRoot, { withFileTypes: true })
    const cutoff = this.now() - WORKDIR_RETENTION_MS
    for (const e of entries) {
      if (!e.isDirectory()) continue
      const row = await this.deps.repo.get(e.name)
      const stale =
        !row ||
        row.archivedAt !== null ||
        (TERMINAL.has(row.status) && row.finishedAt && row.finishedAt.getTime() < cutoff)
      if (stale) await rm(join(this.deps.workRoot, e.name), { recursive: true, force: true })
    }
  }
}

const exists = (path: string | undefined): Promise<boolean> =>
  path
    ? access(path).then(
        () => true,
        () => false
      )
    : Promise.resolve(false)
