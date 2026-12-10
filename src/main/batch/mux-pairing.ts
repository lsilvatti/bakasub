import { basename, dirname, extname } from 'node:path'
import type {
  BatchMuxPlan,
  BatchMuxPlanItem,
  BatchMuxPlanSubtitle
} from '../../shared/ipc-contract'
import { parseReleaseName } from '../../shared/release-name'
import { langFromFilename } from '../media/naming'
import type { ScannedFile } from './scan-files'

/** Max subtitles per MKV (matches standalone `mux` jobs). */
export const MAX_SUBTITLES_PER_VIDEO = 32

/** Release subtitle subfolders treated as the parent video's directory (`Show/Subs/ep1.en.srt`). */
const SUBTITLE_DIRS: ReadonlySet<string> = new Set(['subs', 'subtitles'])
/** Trailing flags after the language code excluded from the base stem (`ep1.pt-BR.forced.srt`). */
const FLAG_SUFFIX = /\.(?:forced|sdh|cc|hi)$/

export type MuxPairing = Pick<BatchMuxPlan, 'items' | 'unmatchedVideos' | 'unmatchedSubtitles'>

interface Entry {
  file: ScannedFile
  dir: string
  /** Lowercased filename without extension. */
  stem: string
}

/**
 * Deterministic pairing of MKVs with external subtitles (no fuzzy/edit-distance matching;
 * unmatched files go to `unmatchedSubtitles`):
 *
 *  1. Same folder (`Subs`/`Subtitles` counts as the video's folder) and same base stem,
 *     ignoring language/flag suffixes (`X.mkv` <-> `X.pt-BR.srt`, `X.en.forced.ass`).
 *  2. Fallback when no stem matches: same folder and same season/episode parsed from the name
 *     (`S01E05`, `1x05`, or absolute `Show - 28`).
 *  3. Multiple candidate videos under any rule are ambiguous and left unmatched.
 */
export function pairMux(
  videoFiles: readonly ScannedFile[],
  subtitleFiles: readonly ScannedFile[]
): MuxPairing {
  const videos = videoFiles.map((file): Entry => entry(file, dirname(file.path)))
  const byStem = new Map<string, Entry[]>()
  const byEpisode = new Map<string, Entry[]>()
  for (const v of videos) {
    push(byStem, `${v.dir}\0${v.stem}`, v)
    const ep = episodeKey(v.file.path)
    if (ep) push(byEpisode, `${v.dir}\0${ep}`, v)
  }

  const assigned = new Map<ScannedFile, BatchMuxPlanItem['subtitles']>()
  const unmatchedSubtitles: BatchMuxPlanSubtitle[] = []

  for (const file of subtitleFiles) {
    const sub = entry(file, subtitleDir(file.path))
    const language = languageOf(file.path)
    const out: BatchMuxPlanSubtitle = { path: file.path, relPath: file.relPath, language }

    let by: 'name' | 'episode' = 'name'
    let candidates =
      byStem.get(`${sub.dir}\0${sub.stem}`) ?? byStem.get(`${sub.dir}\0${baseStem(sub.stem)}`) ?? []
    if (candidates.length === 0) {
      by = 'episode'
      const ep = episodeKey(file.path)
      candidates = (ep && byEpisode.get(`${sub.dir}\0${ep}`)) || []
    }
    const target = candidates.length === 1 ? candidates[0].file : null
    const list = target && (assigned.get(target) ?? [])
    if (!target || !list || list.length >= MAX_SUBTITLES_PER_VIDEO) {
      unmatchedSubtitles.push(out)
      continue
    }
    list.push({ ...out, matchedBy: by })
    assigned.set(target, list)
  }

  const items: BatchMuxPlanItem[] = []
  const unmatchedVideos: BatchMuxPlan['unmatchedVideos'] = []
  for (const { file } of videos) {
    const subtitles = assigned.get(file)
    const video = { path: file.path, relPath: file.relPath }
    if (subtitles?.length) items.push({ video, subtitles })
    else unmatchedVideos.push(video)
  }
  return { items, unmatchedVideos, unmatchedSubtitles }
}

function entry(file: ScannedFile, dir: string): Entry {
  return { file, dir, stem: basename(file.path, extname(file.path)).toLowerCase() }
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

/** Language from filename suffix (`ep1.pt-BR.srt`, `ep1.en.forced.ass`), or `und` if absent. */
function languageOf(path: string): string {
  let stem = basename(path, extname(path))
  while (FLAG_SUFFIX.test(stem.toLowerCase())) stem = stem.slice(0, stem.lastIndexOf('.'))
  return langFromFilename(`${stem}.srt`) ?? 'und'
}

/** Logical directory for pairing: `Show/Subs/x.srt` maps to `Show/`. */
function subtitleDir(path: string): string {
  const dir = dirname(path)
  return SUBTITLE_DIRS.has(basename(dir).toLowerCase()) ? dirname(dir) : dir
}

/** Strips up to 3 recognized language/flag suffixes (`ep1.en.forced` -> `ep1`). */
function baseStem(stem: string): string {
  let s = stem
  for (let i = 0; i < 3; i++) {
    if (FLAG_SUFFIX.test(s)) s = s.replace(FLAG_SUFFIX, '')
    else if (langFromFilename(`${s}.srt`)) s = s.slice(0, s.lastIndexOf('.'))
    else break
  }
  return s
}

/** `se:1:5` (SxxExx / 1x05) or `abs:28` (seasonless anime). Returns null if unnumbered. */
function episodeKey(path: string): string | null {
  const r = parseReleaseName(path)
  if (r.season !== undefined && r.episode !== undefined) return `se:${r.season}:${r.episode}`
  if (r.absoluteEpisode !== undefined) return `abs:${r.absoluteEpisode}`
  return null
}
