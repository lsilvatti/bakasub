import { extname } from 'node:path'
import type {
  BatchMuxPlan,
  BatchMuxPlanRequest,
  BatchPlan,
  BatchPlanItem,
  BatchPlanRequest
} from '../../shared/ipc-contract'
import type { MkvToolnix } from '../media/mkvtoolnix-service'
import { MEDIA_EXTENSIONS, SUBTITLE_EXTENSIONS } from '../media/path-guard'
import { mapPool } from './pool'
import { pairMux } from './mux-pairing'
import { collectFiles, scanFolder, type ScannedFile } from './scan-files'
import {
  discoverLooseSubtitles,
  type DiscoverLooseSubtitlesOptions,
  type LooseSubtitleCandidate
} from '../media/loose-subtitles'
import { selectExtractTracks, selectTranslationSource } from './track-selection'

/** `mkvmerge -J` is lightweight; cap concurrency to avoid saturating disk I/O. */
const PROBE_CONCURRENCY = 4

async function enumerate(
  source: BatchPlanRequest['source'],
  extensions: readonly string[]
): Promise<{
  files: ScannedFile[]
  rejected: BatchPlan['rejected']
  truncated: boolean
  root: string | null
}> {
  if (source.type === 'folder') {
    const r = await scanFolder(source.path, { recursive: source.recursive ?? false, extensions })
    return { files: r.files, rejected: [], truncated: r.truncated, root: r.root }
  }
  const r = await collectFiles(source.paths, extensions)
  return { files: r.files, rejected: r.rejected, truncated: false, root: null }
}

/**
 * Plans a `mux` batch by scanning and pairing videos with subtitles (`mux-pairing.ts`).
 * Skips probing: the job itself validates the parsed subtitles and MKV container.
 */
export async function planMuxBatch(req: BatchMuxPlanRequest): Promise<BatchMuxPlan> {
  const { files, rejected, truncated, root } = await enumerate(req.source, [
    ...MEDIA_EXTENSIONS,
    ...SUBTITLE_EXTENSIONS
  ])
  const isSubtitle = (f: ScannedFile): boolean =>
    (SUBTITLE_EXTENSIONS as readonly string[]).includes(extname(f.path).toLowerCase())
  const pairing = pairMux(
    files.filter((f) => !isSubtitle(f)),
    files.filter(isSubtitle)
  )
  return { kind: 'mux', root, ...pairing, rejected, truncated }
}

/**
 * Builds a batch plan by enumerating inputs, probing MKVs, and pre-selecting tracks.
 * Performs no writes; the UI presents this plan for review before calling `create`.
 */
export async function planBatch(
  req: BatchPlanRequest,
  deps: {
    mkv: Pick<MkvToolnix, 'probe'>
    preferredSourceLangs: () => Promise<string[]>
    /** Sidecar subtitles next to the video (`pipeline`). Defaults to `discoverLooseSubtitles`. */
    looseSubtitles?: (
      videoPath: string,
      opts: DiscoverLooseSubtitlesOptions
    ) => Promise<LooseSubtitleCandidate[]>
  },
  opts: { confine?: (path: string) => Promise<string> } = {}
): Promise<BatchPlan> {
  const extensions = req.kind === 'translate' ? SUBTITLE_EXTENSIONS : MEDIA_EXTENSIONS
  const { files, rejected, truncated, root } = await enumerate(req.source, extensions)

  if (req.kind === 'translate') {
    const items = files.map((f): BatchPlanItem => ({
      path: f.path,
      relPath: f.relPath,
      selected: []
    }))
    return { kind: req.kind, root, items, rejected, truncated }
  }

  const prefs = await deps.preferredSourceLangs()
  const discover = deps.looseSubtitles ?? discoverLooseSubtitles
  const items = await mapPool(files, PROBE_CONCURRENCY, async (f): Promise<BatchPlanItem> => {
    const base = { path: f.path, relPath: f.relPath }
    let info
    try {
      info = await deps.mkv.probe(f.path)
    } catch (err) {
      return {
        ...base,
        selected: [],
        skipped: 'probe-failed',
        error: err instanceof Error ? err.message : String(err)
      }
    }
    const tracks = [...info.subtitles]
    if (req.kind === 'extract') {
      const pick = selectExtractTracks(tracks)
      if ('reason' in pick) return { ...base, tracks, selected: [], skipped: pick.reason }
      return { ...base, tracks, selected: pick.trackIds }
    }

    // Listing failures never abort the plan: an unreadable folder yields no loose subtitles (already logged by the module).
    const loose = await discover(f.path, {
      targetLang: req.targetLang,
      confine: opts.confine
    }).catch(() => [])
    const withLoose = loose.length ? { looseSubtitles: loose } : {}
    const pick = selectTranslationSource(tracks, loose, prefs)
    if ('reason' in pick)
      return { ...base, tracks, ...withLoose, selected: [], skipped: pick.reason }
    if (pick.origin === 'loose') {
      const chosen = loose.find((l) => l.path === pick.path)
      return {
        ...base,
        tracks,
        ...withLoose,
        selected: [],
        subtitle: { path: pick.path, ...(chosen?.language ? { language: chosen.language } : {}) }
      }
    }
    return { ...base, tracks, ...withLoose, selected: [pick.id] }
  })
  return { kind: req.kind, root, items, rejected, truncated }
}
