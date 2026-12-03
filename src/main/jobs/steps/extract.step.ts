import { join } from 'node:path'
import { AppError } from '../../errors'
import { ensureFreeSpace } from '../../media/path-guard'
import { fileArtifact } from '../artifacts'
import { extractionGate } from '../serial-gate'
import type { Step } from '../step-context'

const EXTRACT_FREE_BYTES = 100 * 1024 * 1024

/**
 * Uma única passada para todas as faixas, dentro do diretório de trabalho: `mkvextract` num
 * Matroska, ffmpeg num MP4. Uma extração por vez no app (`extractionGate`).
 */
export const extractStep: Step = async (ctx) => {
  const { spec } = ctx
  const ids =
    spec.kind === 'extract'
      ? spec.trackIds
      : spec.kind === 'pipeline' && spec.trackId !== undefined
        ? [spec.trackId]
        : []
  const tracks = ids.map((id) => {
    const t = ctx.artifacts.probe?.tracks.find((x) => x.id === id)
    if (!t?.format) throw new AppError('INVALID_INPUT', `Track ${id} is not available`)
    return {
      id,
      format: t.format,
      language: t.language,
      streamId: t.streamId,
      output: join(ctx.workDir, `track-${id}.${t.format}`)
    }
  })
  await ensureFreeSpace(ctx.workDir, EXTRACT_FREE_BYTES)
  const tool = ctx.artifacts.probe?.mp4 ? 'ffmpeg' : 'mkvextract'
  // Uma extração por vez no app (`extractionGate`): esperando a vez, o job aparece na fila.
  await extractionGate.run(
    ctx.signal,
    async () => {
      ctx.progress({ stepFraction: 0 })
      if (tool === 'ffmpeg') {
        await ctx.deps.ffmpeg.extractSubtitles(
          spec.source,
          tracks.map((t) => ({ streamId: t.streamId!, output: t.output })),
          { signal: ctx.signal }
        )
      } else {
        const { warnings } = await ctx.deps.mkv.extract(
          spec.source,
          tracks.map((t) => ({ trackId: t.id, output: t.output })),
          { signal: ctx.signal, onProgress: (f) => ctx.progress({ stepFraction: f }) }
        )
        warnings.forEach((message) => ctx.warn({ code: 'tool', message }))
      }
    },
    () => ctx.progress({ queued: true })
  )
  const files: NonNullable<typeof ctx.artifacts.extract>['files'] = []
  for (const t of tracks) {
    const a = await fileArtifact(t.output).catch(() => {
      throw new AppError('MEDIA_TOOL_FAILED', `${tool} did not produce track ${t.id}`)
    })
    files.push({
      ...a,
      trackId: t.id,
      format: t.format,
      ...(t.language ? { language: t.language } : {})
    })
  }
  ctx.artifacts.extract = { files }
}
