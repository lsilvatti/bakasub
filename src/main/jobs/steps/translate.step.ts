import { join } from 'node:path'
import type { FailedLine } from '../../../shared/ipc-contract'
import type { LineFailure } from '../../llm/chunk-translator'
import { TranslationCancelled } from '../../llm/translate-document'
import { analyzeCoverage, type SubtitleDocument } from '../../parsers'
import {
  analyzeTermConsistency,
  describeGlossaryDeviations,
  describeVariations
} from '../../quality/term-consistency'
import { fileArtifact } from '../artifacts'
import { mergeRetriedLines } from '../line-retry'
import type { Step } from '../step-context'
import { writeSubtitle } from './subtitle-io'
import { mediaWarning } from './prompt-summary'
import { translationInput } from './translation-input'

/** Lê a legenda (origem ou faixa extraída), traduz e grava o resultado no diretório de trabalho. */
export const translateStep: Step = async (ctx) => {
  const input = await translationInput(ctx)
  const { doc, format, formatId: id } = input
  // Aqui (e não no preflight): esta etapa sempre roda na execução que produz o resultado final,
  // inclusive depois de `jobs:confirm`, quando o preflight já está concluído e não roda de novo.
  const missing = mediaWarning(input)
  if (missing) ctx.warn(missing)
  let result
  try {
    result = await ctx.deps.translator.translate(
      {
        doc,
        format,
        preset: input.preset,
        media: input.media,
        mediaScope: input.mediaScope,
        memory: input.memory,
        targetLang: input.targetLang,
        sourceLang: input.sourceLang,
        ...(input.retry ? { scope: input.retry.scope } : {})
      },
      {
        signal: ctx.signal,
        ...(ctx.laneShare ? { laneShare: ctx.laneShare } : {}),
        onProgress: (p) =>
          ctx.progress({
            stepFraction: p.total ? p.done / p.total : undefined,
            translation: {
              done: p.done,
              total: p.total,
              cached: p.cached,
              ...(p.chunk ? { chunk: p.chunk } : {}),
              ...(p.timeline ? { timeline: p.timeline } : {})
            },
            cost: p.cost,
            ...(p.waiting ? { waiting: p.waiting } : {})
          })
      }
    )
  } catch (err) {
    if (err instanceof TranslationCancelled) ctx.recordUsage(err.usage)
    throw err
  }
  ctx.recordUsage(result.usage)
  for (const n of result.notices ?? []) ctx.warn(n)

  const out = join(ctx.workDir, `translated.${id}`)
  // Nova tentativa: o arquivo de antes, só com as falas do escopo trocadas.
  const translated = input.retry
    ? mergeRetriedLines(input.retry.base, result.doc, input.retry.scope.cueIds)
    : result.doc
  const fixes = (await writeSubtitle(out, translated, format)).filter(
    (code) => !input.cleanupFixes?.has(code)
  )
  // O arquivo de antes já passou pelo reparo: o que sobrar foi avisado na primeira tradução.
  if (fixes.length && !input.retry) ctx.warn({ code: 'auto-fixed', fixes: [...new Set(fixes)] })
  // Local e determinística (sem LLM): termos recorrentes traduzidos de formas diferentes.
  const consistency = analyzeTermConsistency(doc, translated, input.preset, {
    glossary: input.preset.glossary,
    skipCueIds: new Set(result.failed.map((f) => f.cueId))
  })
  ctx.deps.log?.info(describeVariations(consistency))
  const glossaryLine = describeGlossaryDeviations(consistency)
  if (glossaryLine) ctx.deps.log?.info(glossaryLine)
  ctx.artifacts.translate = {
    file: { ...(await fileArtifact(out)), format: id },
    failedLines: describeFailures(doc, result.failed),
    usage: result.usage,
    cache: { ...result.cache, copies: result.copies },
    consistency,
    ...(input.cleanup ? { cleanup: input.cleanup } : {})
  }
}

/** Falhas com o trecho e o tempo da fala de origem, para a UI mostrar o que ficou sem tradução. */
export function describeFailures(
  doc: SubtitleDocument<unknown>,
  failed: readonly LineFailure[]
): FailedLine[] {
  if (!failed.length) return []
  const entries = new Map(
    analyzeCoverage(doc, { failures: failed, maxEntries: doc.items.length }).entries.flatMap((e) =>
      e.ref.kind === 'cue' ? [[e.ref.cueId, e] as const] : []
    )
  )
  return failed.map((f) => {
    const e = entries.get(f.cueId)
    return {
      cueId: f.cueId,
      reason: f.reason,
      ...(e ? { excerpt: e.excerpt, location: { ...e.location } } : {})
    }
  })
}
