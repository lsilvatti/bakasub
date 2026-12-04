import type { Job, JobStatus, SonarrLibrarySeriesItem } from '@shared/ipc-contract'
import { inspectMappingPath, type ParsedMappingPath } from '@shared/integration-validation'

export type ActiveLibraryJobState = 'running' | 'queued'

const ACTIVE_JOB_STATUSES: ReadonlySet<JobStatus> = new Set([
  'queued',
  'running',
  'awaiting-confirmation'
])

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
