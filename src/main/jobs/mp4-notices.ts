import type { JobWarning } from '../../shared/ipc-contract'
import type { Artifacts } from './artifacts'
import type { JobSpec } from './job-spec'

/**
 * O que se perdeu por a origem ser MP4. Derivado dos artefatos persistidos, e não de `ctx.warn`:
 * o aviso vale mesmo quando a etapa foi concluída numa execução anterior (confirmação, retry).
 */
export function mp4Notices(spec: JobSpec, a: Artifacts): JobWarning[] {
  if (!a.probe?.mp4) return []
  const notices: JobWarning[] = []
  if (a.extract?.files.length) notices.push({ code: 'mp4-extracted' })
  // O `mkvmerge` converte as faixas de texto mantidas e descarta itálico e negrito.
  const keptText =
    a.mux &&
    (spec.kind === 'mux' || spec.kind === 'pipeline') &&
    spec.keepOriginalSubtitles &&
    a.probe.tracks.some((t) => t.format !== null)
  if (keptText) notices.push({ code: 'mp4-originals' })
  return notices
}
