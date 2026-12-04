import type {
  Job,
  JobProgress,
  JobStatus,
  SonarrEpisodeItem,
  SonarrLibrarySeriesItem
} from '@shared/ipc-contract'
import { inspectMappingPath, type ParsedMappingPath } from '@shared/integration-validation'

export type ActiveLibraryJobState = 'running' | 'queued'

export interface ActiveEpisodeJob {
  id: string
  status: 'running' | 'queued' | 'awaiting-confirmation'
  progressPct: number | null
}

const ACTIVE_JOB_STATUSES: ReadonlySet<JobStatus> = new Set([
  'queued',
  'running',
  'awaiting-confirmation'
])

const STATUS_PRIORITY: Record<ActiveEpisodeJob['status'], number> = {
  running: 3,
  'awaiting-confirmation': 2,
  queued: 1
}

function sameParsedPath(a: ParsedMappingPath, b: ParsedMappingPath): boolean {
  if (a.rootKey !== b.rootKey) return false
  if (a.compareSegments.length !== b.compareSegments.length) return false
  for (let i = 0; i < a.compareSegments.length; i++) {
    if (a.compareSegments[i] !== b.compareSegments[i]) return false
  }
  return true
}

function jobProgressPct(progress: JobProgress): number | null {
  const tr = progress.translation
  if (tr && tr.total > 0) {
    return Math.min(100, Math.max(0, Math.round((tr.done / tr.total) * 100)))
  }
  if (typeof progress.stepFraction === 'number' && Number.isFinite(progress.stepFraction)) {
    return Math.min(100, Math.max(0, Math.round(progress.stepFraction * 100)))
  }
  return null
}

function isStrictlyInsideFolder(file: ParsedMappingPath, folder: ParsedMappingPath): boolean {
  if (file.rootKey !== folder.rootKey) return false
  if (file.compareSegments.length <= folder.compareSegments.length) return false
  for (let i = 0; i < folder.compareSegments.length; i++) {
    if (file.compareSegments[i] !== folder.compareSegments[i]) return false
  }
  return true
}

/**
 * Maps active jobs (`running`, `queued`, `awaiting-confirmation`) to Sonarr series IDs by
 * matching `job.source` against each series' mapped folder path (deepest match wins).
 */
export function matchActiveSeriesJobs(
  series: readonly Pick<SonarrLibrarySeriesItem, 'id' | 'path'>[],
  jobs: readonly Pick<Job, 'source' | 'status'>[]
): Map<number, ActiveLibraryJobState> {
  const result = new Map<number, ActiveLibraryJobState>()
  const activeJobs = jobs.filter((j) => ACTIVE_JOB_STATUSES.has(j.status))
  if (activeJobs.length === 0 || series.length === 0) return result

  const compiledSeries: { id: number; folder: ParsedMappingPath }[] = []
  for (const item of series) {
    const parsed = inspectMappingPath(item.path)
    if (parsed.ok) compiledSeries.push({ id: item.id, folder: parsed.parsed })
  }
  if (compiledSeries.length === 0) return result

  for (const job of activeJobs) {
    const parsedSource = inspectMappingPath(job.source)
    if (!parsedSource.ok || parsedSource.parsed.compareSegments.length === 0) continue

    let bestDepth = -1
    let bestIds: number[] = []
    for (const entry of compiledSeries) {
      if (!isStrictlyInsideFolder(parsedSource.parsed, entry.folder)) continue
      const depth = entry.folder.compareSegments.length
      if (depth > bestDepth) {
        bestDepth = depth
        bestIds = [entry.id]
      } else if (depth === bestDepth) {
        bestIds.push(entry.id)
      }
    }

    const nextState: ActiveLibraryJobState = job.status === 'running' ? 'running' : 'queued'
    for (const id of bestIds) {
      const current = result.get(id)
      if (current === 'running') continue
      result.set(id, nextState)
    }
  }

  return result
}

/**
 * Maps active jobs (`running`, `queued`, `awaiting-confirmation`) to Sonarr episode IDs by
 * comparing `job.source` against each episode's video path and external loose subtitle paths.
 */
export function matchActiveEpisodeJobs(
  episodes: readonly Pick<SonarrEpisodeItem, 'id' | 'path' | 'subtitles'>[],
  jobs: readonly Pick<Job, 'id' | 'source' | 'status' | 'progress'>[]
): Map<number, ActiveEpisodeJob> {
  const result = new Map<number, ActiveEpisodeJob>()
  const activeJobs = jobs.filter((j) => ACTIVE_JOB_STATUSES.has(j.status))
  if (activeJobs.length === 0 || episodes.length === 0) return result

  const parsedJobs: {
    id: string
    status: ActiveEpisodeJob['status']
    progressPct: number | null
    source: ParsedMappingPath
  }[] = []
  for (const job of activeJobs) {
    const parsed = inspectMappingPath(job.source)
    if (!parsed.ok) continue
    parsedJobs.push({
      id: job.id,
      status: job.status as ActiveEpisodeJob['status'],
      progressPct: job.status === 'running' ? jobProgressPct(job.progress) : null,
      source: parsed.parsed
    })
  }
  if (parsedJobs.length === 0) return result

  for (const ep of episodes) {
    const candidatePaths: ParsedMappingPath[] = []
    if (ep.path) {
      const parsedEp = inspectMappingPath(ep.path)
      if (parsedEp.ok) candidatePaths.push(parsedEp.parsed)
    }
    for (const sub of ep.subtitles) {
      if (sub.source === 'external' && sub.path) {
        const parsedSub = inspectMappingPath(sub.path)
        if (parsedSub.ok) candidatePaths.push(parsedSub.parsed)
      }
    }
    if (candidatePaths.length === 0) continue

    let best: ActiveEpisodeJob | undefined
    for (const job of parsedJobs) {
      if (!candidatePaths.some((p) => sameParsedPath(p, job.source))) continue
      if (!best || STATUS_PRIORITY[job.status] > STATUS_PRIORITY[best.status]) {
        best = { id: job.id, status: job.status, progressPct: job.progressPct }
      }
    }
    if (best) result.set(ep.id, best)
  }

  return result
}
