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
 * Junta as legendas ao vídeo e substitui o MKV de origem (troca atômica: `.partial` + rename). Uma
 * nova tentativa de falas ou nova tradução troca a faixa do BakaSub naquele idioma.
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

  // O vídeo é substituído no lugar (de MP4, vira `<base>.mkv` ao lado): gravado em `.partial` e
  // renomeado por cima só no fim. O lock garante que dois jobs no mesmo arquivo não se atropelem.
  // Um job de antes desta regra gravou um MKV à parte: a nova tentativa ou retradução dele
  // substitui esse arquivo, como antes.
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
      // Lido agora, e não no probe: outro job (ou uma tentativa anterior deste) pode já ter
      // substituído o arquivo. Uma tradução anterior do BakaSub no mesmo idioma sai, não duplica.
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
