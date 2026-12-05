import type {
  Job,
  JobProgress,
  JobStatus,
  LibrarySubtitle,
  RadarrLibraryMovieItem,
  SonarrEpisodeItem,
  SonarrLibrarySeriesItem
} from '@shared/ipc-contract'
import { inspectMappingPath, type ParsedMappingPath } from '@shared/integration-validation'

export type ActiveLibraryJobState = 'running' | 'queued'

export interface ActiveLibraryJob {
  id: string
  status: 'running' | 'queued' | 'awaiting-confirmation'
  progressPct: number | null
}

export type ActiveEpisodeJob = ActiveLibraryJob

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

function fileStem(segment: string): string {
  const dot = segment.lastIndexOf('.')
  return dot > 0 ? segment.slice(0, dot) : segment
}

/**
 * Maps active jobs (`running`, `queued`, `awaiting-confirmation`) to Radarr movie IDs by
 * matching `job.source` directly against `filePath` or its deepest containing `path` folder
 * (disambiguating flat multi-movie folders by `filePath` stem).
 */
export function matchActiveMovieJobs(
  movies: readonly Pick<RadarrLibraryMovieItem, 'id' | 'path' | 'filePath'>[],
  jobs: readonly Pick<Job, 'source' | 'status'>[]
): Map<number, ActiveLibraryJobState> {
  const result = new Map<number, ActiveLibraryJobState>()
  const activeJobs = jobs.filter((j) => ACTIVE_JOB_STATUSES.has(j.status))
  if (activeJobs.length === 0 || movies.length === 0) return result

  interface CompiledMovie {
    id: number
    folder: ParsedMappingPath | null
    file: ParsedMappingPath | null
    fileName: string | null
    fileStem: string | null
  }

  const compiled: CompiledMovie[] = []
  for (const movie of movies) {
    const folderRes = movie.path ? inspectMappingPath(movie.path) : null
    const fileRes = movie.filePath ? inspectMappingPath(movie.filePath) : null
    const parsedFile = fileRes?.ok ? fileRes.parsed : null
    const fileName =
      parsedFile && parsedFile.compareSegments.length > 0
        ? parsedFile.compareSegments[parsedFile.compareSegments.length - 1]
        : null
    compiled.push({
      id: movie.id,
      folder: folderRes?.ok ? folderRes.parsed : null,
      file: parsedFile,
      fileName,
      fileStem: fileName ? fileStem(fileName) : null
    })
  }

  const setJobState = (id: number, nextState: ActiveLibraryJobState): void => {
    if (result.get(id) === 'running') return
    result.set(id, nextState)
  }

  for (const job of activeJobs) {
    const parsedSource = inspectMappingPath(job.source)
    if (!parsedSource.ok || parsedSource.parsed.compareSegments.length === 0) continue

    const nextState: ActiveLibraryJobState = job.status === 'running' ? 'running' : 'queued'
    let matchedDirect = false
    for (const entry of compiled) {
      if (entry.file && sameParsedPath(parsedSource.parsed, entry.file)) {
        setJobState(entry.id, nextState)
        matchedDirect = true
      }
    }
    if (matchedDirect) continue

    let bestDepth = -1
    let candidates: CompiledMovie[] = []
    for (const entry of compiled) {
      if (!entry.folder || !isStrictlyInsideFolder(parsedSource.parsed, entry.folder)) continue
      const depth = entry.folder.compareSegments.length
      if (depth > bestDepth) {
        bestDepth = depth
        candidates = [entry]
      } else if (depth === bestDepth) {
        candidates.push(entry)
      }
    }

    if (candidates.length === 1) {
      setJobState(candidates[0].id, nextState)
    } else if (candidates.length > 1) {
      const outFile =
        parsedSource.parsed.compareSegments[parsedSource.parsed.compareSegments.length - 1]
      const outStem = fileStem(outFile)
      for (const candidate of candidates) {
        if (!candidate.fileName || !candidate.fileStem) continue
        if (
          outFile === candidate.fileName ||
          outFile.startsWith(`${candidate.fileStem}.`) ||
          outStem === candidate.fileStem
        ) {
          setJobState(candidate.id, nextState)
        }
      }
    }
  }

  return result
}

interface ParsedActiveJob {
  id: string
  status: ActiveLibraryJob['status']
  progressPct: number | null
  source: ParsedMappingPath
}

function collectParsedActiveJobs(
  jobs: readonly Pick<Job, 'id' | 'source' | 'status' | 'progress'>[]
): ParsedActiveJob[] {
  const parsedJobs: ParsedActiveJob[] = []
  for (const job of jobs) {
    if (!ACTIVE_JOB_STATUSES.has(job.status)) continue
    const parsed = inspectMappingPath(job.source)
    if (!parsed.ok) continue
    parsedJobs.push({
      id: job.id,
      status: job.status as ActiveLibraryJob['status'],
      progressPct: job.status === 'running' ? jobProgressPct(job.progress) : null,
      source: parsed.parsed
    })
  }
  return parsedJobs
}

function pickBestMatchingJob(
  parsedJobs: readonly ParsedActiveJob[],
  matches: (jobSource: ParsedMappingPath) => boolean
): ActiveLibraryJob | null {
  let best: ActiveLibraryJob | null = null
  for (const job of parsedJobs) {
    if (!matches(job.source)) continue
    if (!best || STATUS_PRIORITY[job.status] > STATUS_PRIORITY[best.status]) {
      best = { id: job.id, status: job.status, progressPct: job.progressPct }
    }
  }
  return best
}

function collectSubtitleCandidatePaths(
  videoPath: string | null | undefined,
  subtitles: readonly Pick<LibrarySubtitle, 'source' | 'path'>[]
): ParsedMappingPath[] {
  const candidatePaths: ParsedMappingPath[] = []
  if (videoPath) {
    const parsedVideo = inspectMappingPath(videoPath)
    if (parsedVideo.ok) candidatePaths.push(parsedVideo.parsed)
  }
  for (const sub of subtitles) {
    if (sub.source === 'external' && sub.path) {
      const parsedSub = inspectMappingPath(sub.path)
      if (parsedSub.ok) candidatePaths.push(parsedSub.parsed)
    }
  }
  return candidatePaths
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
  const parsedJobs = collectParsedActiveJobs(jobs)
  if (parsedJobs.length === 0 || episodes.length === 0) return result

  for (const ep of episodes) {
    const candidatePaths = collectSubtitleCandidatePaths(ep.path, ep.subtitles)
    if (candidatePaths.length === 0) continue

    const best = pickBestMatchingJob(parsedJobs, (src) =>
      candidatePaths.some((p) => sameParsedPath(p, src))
    )
    if (best) result.set(ep.id, best)
  }

  return result
}

/**
 * Finds the highest-priority active job (`running`, `awaiting-confirmation`, `queued`) matching a
 * movie's video file, external loose subtitle files, or sibling files sharing the movie stem inside
 * its folder.
 */
export function matchActiveMovieDetailJob(
  movie: Pick<RadarrLibraryMovieItem, 'path' | 'filePath'>,
  subtitles: readonly Pick<LibrarySubtitle, 'source' | 'path'>[],
  jobs: readonly Pick<Job, 'id' | 'source' | 'status' | 'progress'>[]
): ActiveLibraryJob | null {
  const parsedJobs = collectParsedActiveJobs(jobs)
  if (parsedJobs.length === 0) return null

  const candidatePaths = collectSubtitleCandidatePaths(movie.filePath, subtitles)
  const folderRes = movie.path ? inspectMappingPath(movie.path) : null
  const folder = folderRes?.ok ? folderRes.parsed : null
  const fileRes = movie.filePath ? inspectMappingPath(movie.filePath) : null
  const parsedFile = fileRes?.ok ? fileRes.parsed : null
  const fileName =
    parsedFile && parsedFile.compareSegments.length > 0
      ? parsedFile.compareSegments[parsedFile.compareSegments.length - 1]
      : null
  const stem = fileName ? fileStem(fileName) : null

  return pickBestMatchingJob(parsedJobs, (src) => {
    if (candidatePaths.some((p) => sameParsedPath(p, src))) return true
    if (!folder || !fileName || !stem || !isStrictlyInsideFolder(src, folder)) return false
    const outFile = src.compareSegments[src.compareSegments.length - 1]
    if (!outFile) return false
    return outFile === fileName || outFile.startsWith(`${stem}.`) || fileStem(outFile) === stem
  })
}
