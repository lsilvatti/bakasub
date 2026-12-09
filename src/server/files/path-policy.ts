import { AppError } from '../../main/errors'
import type { InvokeChannel } from '../../shared/ipc-contract'
import type { SubtitleCacheRoot } from './subtitle-cache-root'
import type { VolumeRoots } from './volume-roots'

interface ExtractedPaths {
  /** Paths that must exist inside the roots (`not-found` and `outside-roots` both fail). */
  required: string[]
  /**
   * Subtitle files the operation only reads: inside the roots, or else a subtitle saved by
   * `subtitles:download` in the OpenSubtitles cache. Never a video, an output folder or a target.
   */
  subtitleInputs: string[]
  /**
   * Optional batch-plan loose files: `outside-roots` / `relative` still fail, while an
   * in-root missing file is left for `collectFiles` to place in `rejected`.
   */
  planFiles: string[]
}

function collectJobPaths(req: Record<string, unknown>): ExtractedPaths {
  const required: string[] = []
  const subtitleInputs: string[] = []
  if (typeof req.source === 'string') required.push(req.source)
  if (typeof req.outputDir === 'string') required.push(req.outputDir)
  if (req.subtitle && typeof req.subtitle === 'object') {
    const subPath = (req.subtitle as Record<string, unknown>).path
    if (typeof subPath === 'string') subtitleInputs.push(subPath)
  }
  if (Array.isArray(req.subtitles)) {
    for (const item of req.subtitles) {
      if (item && typeof item === 'object') {
        const subPath = (item as Record<string, unknown>).path
        if (typeof subPath === 'string') subtitleInputs.push(subPath)
      }
    }
  }
  return { required, subtitleInputs, planFiles: [] }
}

function extractPaths(channel: InvokeChannel, payload: unknown): ExtractedPaths {
  const empty: ExtractedPaths = { required: [], subtitleInputs: [], planFiles: [] }
  if (!payload || typeof payload !== 'object') return empty
  const req = payload as Record<string, unknown>

  switch (channel) {
    case 'media:probe':
      return { ...empty, required: typeof req.path === 'string' ? [req.path] : [] }

    case 'files:inspect':
      return { ...empty, subtitleInputs: typeof req.path === 'string' ? [req.path] : [] }

    case 'subtitles:search':
      return { ...empty, required: typeof req.videoPath === 'string' ? [req.videoPath] : [] }

    case 'jobs:create':
    case 'jobs:start-preview':
      return collectJobPaths(req)

    case 'batches:plan': {
      const src = req.source
      if (!src || typeof src !== 'object') return empty
      const s = src as Record<string, unknown>
      if (s.type === 'folder' && typeof s.path === 'string') {
        return { ...empty, required: [s.path] }
      }
      if (s.type === 'files' && Array.isArray(s.paths)) {
        return {
          ...empty,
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
          // Loose subtitle of a `pipeline` item: a file next to the video, so inside the roots.
          if (obj.subtitle && typeof obj.subtitle === 'object') {
            const subPath = (obj.subtitle as Record<string, unknown>).path
            if (typeof subPath === 'string') required.push(subPath)
          }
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
      return { ...empty, required }
    }

    default:
      return empty
  }
}

/**
 * Enforces media volume confinement for every operation that accepts filesystem paths
 * over HTTP, reusing `VolumeRoots.resolve` (`realpath`, no `..`, no symlinks leaving roots).
 * Subtitle inputs may also be OpenSubtitles downloads in `subtitleCache`; when one is not, the
 * error from the roots stands.
 */
export async function assertAllowedPaths(
  channel: InvokeChannel,
  payload: unknown,
  roots: VolumeRoots,
  subtitleCache?: SubtitleCacheRoot
): Promise<void> {
  const { required, subtitleInputs, planFiles } = extractPaths(channel, payload)
  for (const p of required) {
    await roots.resolve(p)
  }
  for (const p of subtitleInputs) {
    try {
      await roots.resolve(p)
    } catch (err) {
      if (subtitleCache && (await subtitleCache.resolve(p)) !== null) continue
      throw err
    }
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
