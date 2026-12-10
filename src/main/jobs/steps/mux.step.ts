import { unlink } from 'node:fs/promises'
import { dirname } from 'node:path'
import { AppError } from '../../errors'
import { languageName } from '../../llm/prompt-builder'
import { outputNames } from '../../media/naming'
import { ensureFreeSpace } from '../../media/path-guard'
import { replaceFile } from '../../media/replace-file'
import type { MuxSubtitle } from '../../media/mkvtoolnix'
import { bakasubTrackName } from '../bakasub-track'
import { withPathLock } from '../path-lock'
import type { Step } from '../step-context'

const SPACE_MARGIN = 1.05

/**
 * Muxes subtitles into the video and atomically replaces the source MKV (`.partial` + rename).
 * A line retry or re-translation replaces the existing BakaSub track for that language.
 */
export const muxStep: Step = async (ctx) => {
  const { spec } = ctx
  let subtitles: MuxSubtitle[]
  let subtitleBytes: number
  let lang: string
  if (spec.kind === 'pipeline') {
    const t = ctx.artifacts.translate
    if (!t) throw new AppError('INVALID_INPUT', 'Translated file is missing')
    lang = spec.targetLang
    subtitles = [
      {
        path: t.file.path,
        language: lang,
        name: bakasubTrackName(lang),
        default: spec.setDefault
      }
    ]
    subtitleBytes = t.file.size
    const ext = spec.externalSubtitle
    if (ext?.includeInMux) {
      const srcLang = spec.sourceLang ?? 'und'
      subtitles.push({
        path: ext.path,
        language: srcLang,
        name: srcLang === 'und' ? 'Original' : languageName(srcLang),
        default: false
      })
      subtitleBytes += ext.size
    }
  } else if (spec.kind === 'mux') {
    lang = spec.subtitles[0].language
    subtitles = spec.subtitles.map((s) => ({
      path: s.path,
      language: s.language,
      name: s.name,
      default: s.default
    }))
    subtitleBytes = spec.subtitles.reduce((n, s) => n + s.size, 0)
  } else throw new AppError('INVALID_INPUT', `mux step in a ${spec.kind} job`)

  // Replace the video in place (for MP4, writes `<base>.mkv` alongside): write to `.partial` and
  // rename over the target only on completion. The path lock serializes concurrent jobs on the same
  // file. Legacy jobs wrote a separate MKV; retries and re-translations still replace that file.
  const previous =
    spec.kind === 'pipeline'
      ? (ctx.artifacts.patch?.previous.mkv ?? ctx.artifacts.replace?.mkv)
      : undefined
  const final = previous ?? outputNames.muxed(spec.source)
  await withPathLock(
    final,
    async () => {
      const partial = outputNames.partial(final)
      await ensureFreeSpace(
        dirname(final),
        Math.ceil((spec.sourceSize + subtitleBytes) * SPACE_MARGIN)
      )
      // Re-probed now rather than reusing the initial probe: another job (or a prior attempt of
      // this one) may have replaced the file. Any existing BakaSub track in the same language is dropped.
      const tracks =
        final === spec.source
          ? (await ctx.deps.mkv.probe(spec.source, ctx.signal)).subtitles
          : (ctx.artifacts.probe?.tracks ?? [])
      const stale =
        spec.kind === 'pipeline'
          ? tracks.filter((t) => t.name === bakasubTrackName(lang)).map((t) => t.id)
          : []
      try {
        const { warnings } = await ctx.deps.mkv.mux(
          {
            source: spec.source,
            output: partial,
            subtitles,
            sourceSubtitleTrackIds: tracks.map((t) => t.id).filter((id) => !stale.includes(id)),
            dropSubtitleTrackIds: stale,
            setDefault: spec.setDefault,
            keepOriginalSubtitles: spec.keepOriginalSubtitles
          },
          { signal: ctx.signal, onProgress: (f) => ctx.progress({ stepFraction: f }) }
        )
        await replaceFile(partial, final)
        warnings.forEach((message) => ctx.warn({ code: 'tool', message }))
        ctx.artifacts.mux = { output: final, warnings }
      } catch (err) {
        await unlink(partial).catch(() => undefined)
        throw err
      }
    },
    ctx.signal
  )
}
