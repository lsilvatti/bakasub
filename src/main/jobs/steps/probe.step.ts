import { AppError } from '../../errors'
import { bakasubTrackName } from '../bakasub-track'
import type { Step } from '../step-context'

/**
 * Runs `mkvmerge -J`; verifies requested tracks exist and are extractable/translatable, and checks
 * `ffmpeg` availability for MP4 sources with tracks to extract.
 */
export const probeStep: Step = async (ctx) => {
  const info = await ctx.deps.mkv.probe(ctx.spec.source, ctx.signal)
  const wanted =
    ctx.spec.kind === 'extract'
      ? ctx.spec.trackIds
      : ctx.spec.kind === 'pipeline' && ctx.spec.trackId !== undefined
        ? [ctx.spec.trackId]
        : []
  for (const id of wanted) {
    const t = info.subtitles.find((s) => s.id === id)
    if (!t) throw new AppError('INVALID_INPUT', `No subtitle track with id ${id}`)
    if (!t.format)
      throw new AppError('INVALID_INPUT', `Track ${id} is not supported (${t.unsupported})`)
    // The MKV is replaced in place: if original subtitles were dropped, track IDs shift and a new
    // translation could accidentally target BakaSub's own track.
    if (ctx.spec.kind === 'pipeline' && t.name === bakasubTrackName(ctx.spec.targetLang))
      throw new AppError('INVALID_INPUT', `Track ${id} is already the BakaSub translation`)
  }
  if (info.mp4 && wanted.length) await ctx.deps.ffmpeg.ensureAvailable()
  ctx.artifacts.probe = { tracks: [...info.subtitles], ...(info.mp4 ? { mp4: info.mp4 } : {}) }
}
