import { AppError } from '../../errors'
import { outputNames, playerNames, resolveOutputPath } from '../../media/naming'
import { atomicCopy } from '../artifacts'
import { withPathLock } from '../path-lock'
import type { Step } from '../step-context'

/**
 * Publica os arquivos do diretório de trabalho ao lado da origem (cópia atômica). Um arquivo com o
 * mesmo nome é substituído; a própria origem nunca (aí o nome ganha ` (2)`).
 */
export const writeStep: Step = async (ctx) => {
  const { spec } = ctx
  const outputs: string[] = []
  const opts = { protect: spec.source }
  if (spec.kind === 'extract') {
    const files = ctx.artifacts.extract?.files ?? []
    const player = spec.naming === 'player'
    const names = player
      ? playerNames(spec.source, files)
      : files.map((f) => outputNames.extracted(spec.source, f.trackId, f.language, f.format))
    for (const [i, f] of files.entries()) {
      const final = await resolveOutputPath(spec.outputDir, names[i], opts)
      await withPathLock(final, () => atomicCopy(f.path, final), ctx.signal)
      outputs.push(final)
    }
  } else if (spec.kind === 'translate' || spec.kind === 'pipeline') {
    const t = ctx.artifacts.translate
    if (!t) throw new AppError('INVALID_INPUT', 'Translated file is missing')
    // Nova tentativa de falas ou nova tradução sem o cache: substitui no lugar a legenda publicada
    // antes (nunca a origem).
    const previous = ctx.artifacts.patch?.previous.subtitle ?? ctx.artifacts.replace?.subtitle
    const final =
      previous && previous !== spec.source
        ? previous
        : await resolveOutputPath(
            spec.outputDir,
            outputNames.subtitle(spec.source, spec.targetLang, t.file.format),
            opts
          )
    await withPathLock(final, () => atomicCopy(t.file.path, final), ctx.signal)
    outputs.push(final)
  }
  ctx.artifacts.write = { outputs }
}
