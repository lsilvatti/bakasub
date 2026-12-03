import { AppError } from '../../main/errors'
import type { InvokeChannel } from '../../shared/ipc-contract'
import type { VolumeRoots } from './volume-roots'

interface ExtractedPaths {
  /** Paths that must exist inside the roots (`not-found` and `outside-roots` both fail). */
  required: string[]
  /**
   * Optional batch-plan loose files: `outside-roots` / `relative` still fail, while an
   * in-root missing file is left for `collectFiles` to place in `rejected`.
   */
  planFiles: string[]
}

function collectJobPaths(payload: unknown): string[] {
  if (!payload || typeof payload !== 'object') return []
  const req = payload as Record<string, unknown>
  const paths: string[] = []
  if (typeof req.source === 'string') paths.push(req.source)
  if (typeof req.outputDir === 'string') paths.push(req.outputDir)
  if (req.subtitle && typeof req.subtitle === 'object') {
    const subPath = (req.subtitle as Record<string, unknown>).path
    if (typeof subPath === 'string') paths.push(subPath)
  }
  if (Array.isArray(req.subtitles)) {
    for (const item of req.subtitles) {
      if (item && typeof item === 'object') {
        const subPath = (item as Record<string, unknown>).path
        if (typeof subPath === 'string') paths.push(subPath)
      }
    }
  }
  return paths
}

function extractPaths(channel: InvokeChannel, payload: unknown): ExtractedPaths {
  const empty: ExtractedPaths = { required: [], planFiles: [] }
  if (!payload || typeof payload !== 'object') return empty
  const req = payload as Record<string, unknown>

  switch (channel) {
    case 'media:probe':
    case 'files:inspect':
      return { required: typeof req.path === 'string' ? [req.path] : [], planFiles: [] }

    case 'subtitles:search':
      return { required: typeof req.videoPath === 'string' ? [req.videoPath] : [], planFiles: [] }

    case 'jobs:create':
    case 'jobs:start-preview':
      return { required: collectJobPaths(req), planFiles: [] }

    case 'batches:plan': {
      const src = req.source
      if (!src || typeof src !== 'object') return empty
      const s = src as Record<string, unknown>
      if (s.type === 'folder' && typeof s.path === 'string') {
        return { required: [s.path], planFiles: [] }
      }
      if (s.type === 'files' && Array.isArray(s.paths)) {
        return {
          required: [],
          planFiles: s.paths.filter((p): p is string => typeof p === 'string')
        }
      }
      return empty
    }

    case 'batches:create': {
      const required: string[] = []
      if (typeof req.root === 'string') required.push(req.root)
      if (typeof req.outputDir === 'string') required.push(req.outputDir)
      if (Array.isArray(req.items)) {
        for (const item of req.items) {
          if (!item || typeof item !== 'object') continue
          const obj = item as Record<string, unknown>
          if (typeof obj.path === 'string') required.push(obj.path)
          if (typeof obj.video === 'string') required.push(obj.video)
          if (Array.isArray(obj.subtitles)) {
            for (const sub of obj.subtitles) {
              if (sub && typeof sub === 'object') {
                const subPath = (sub as Record<string, unknown>).path
                if (typeof subPath === 'string') required.push(subPath)
              }
            }
          }
        }
      }
      return { required, planFiles: [] }
    }

    default:
      return empty
  }
}

/**
 * Enforces `BAKASUB_MEDIA_DIRS` confinement for every operation that accepts filesystem paths
 * over HTTP, reusing `VolumeRoots.resolve` (`realpath`, no `..`, no symlinks leaving roots).
 */
export async function assertAllowedPaths(
  channel: InvokeChannel,
  payload: unknown,
  roots: VolumeRoots
): Promise<void> {
  const { required, planFiles } = extractPaths(channel, payload)
  for (const p of required) {
    await roots.resolve(p)
  }
  for (const p of planFiles) {
    try {
      await roots.resolve(p)
    } catch (err) {
      if (err instanceof AppError && err.code === 'INVALID_PATH' && err.message === 'not-found') {
        continue
      }
      throw err
    }
  }
}
