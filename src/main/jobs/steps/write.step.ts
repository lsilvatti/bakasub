import { AppError } from '../../errors'
import { outputNames, playerNames, resolveOutputPath } from '../../media/naming'
import { atomicCopy } from '../artifacts'
import { withPathLock } from '../path-lock'
import type { Step } from '../step-context'

/**
 * Publishes work-directory files alongside the source via atomic copy. Replaces an existing file
 * with the same name, but never overwrites the source itself (appends ` (2)` instead).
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
    // Line retry or cache-bypassing re-translation: replace the previously published subtitle in
    // place (never the source).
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
