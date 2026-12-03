import { AppError } from '../../errors'
import { bakasubTrackName } from '../bakasub-track'
import type { Step } from '../step-context'

/**
 * `mkvmerge -J`; confere que as faixas pedidas existem e são traduzíveis/extraíveis e, num MP4
 * com faixa a extrair, que o ffmpeg está disponível.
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
    // O MKV é substituído no lugar: sem as legendas originais, os ids mudam e uma nova tradução
    // poderia cair na própria tradução do BakaSub.
    if (ctx.spec.kind === 'pipeline' && t.name === bakasubTrackName(ctx.spec.targetLang))
      throw new AppError('INVALID_INPUT', `Track ${id} is already the BakaSub translation`)
  }
  if (info.mp4 && wanted.length) await ctx.deps.ffmpeg.ensureAvailable()
  ctx.artifacts.probe = { tracks: [...info.subtitles], ...(info.mp4 ? { mp4: info.mp4 } : {}) }
}
