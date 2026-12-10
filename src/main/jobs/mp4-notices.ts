import type { JobWarning } from '../../shared/ipc-contract'
import type { Artifacts } from './artifacts'
import type { JobSpec } from './job-spec'

/**
 * Lossy side effects caused by an MP4 source. Derived from persisted artifacts rather than
 * `ctx.warn` so notices survive across resumed runs (confirmation, retry).
 */
export function mp4Notices(spec: JobSpec, a: Artifacts): JobWarning[] {
  if (!a.probe?.mp4) return []
  const notices: JobWarning[] = []
  if (a.extract?.files.length) notices.push({ code: 'mp4-extracted' })
  // `mkvmerge` converts kept text tracks and strips italic/bold styling.
  const keptText =
    a.mux &&
    (spec.kind === 'mux' || spec.kind === 'pipeline') &&
    spec.keepOriginalSubtitles &&
    a.probe.tracks.some((t) => t.format !== null)
  if (keptText) notices.push({ code: 'mp4-originals' })
  return notices
}
