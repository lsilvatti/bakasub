import type { JobResult, PreflightEstimate, SubtitleCleanupReport } from '@shared/ipc-contract'

/** Where the lines of a file go, in the order the screens show them. */
export type LineStage = 'removed' | 'skipped' | 'untranslated' | 'cached' | 'copies' | 'toAi'

export interface LineFunnel {
  /** Lines in the file; `null` when the job did not record the ones left out. */
  file: number | null
  /** Only the stages with at least one line; with `file` known, they add up to it. */
  parts: readonly { stage: LineStage; count: number }[]
  /** Lines the cleanup rewrote (they are also in a part); absent when none. */
  changed?: number
}

type Counts = Pick<
  PreflightEstimate['lines'],
  'cached' | 'copies' | 'toTranslate' | 'skipped' | 'untranslated'
>

/**
 * The single line count of a translation (confirmation, batch review). `c` counts the cleaned
 * subtitle, so the lines the cleanup removed come first and complete the lines in the file.
 */
export function lineFunnel(c: Counts, cleanup?: SubtitleCleanupReport): LineFunnel {
  const all: readonly [LineStage, number | undefined][] = [
    ['removed', cleanup?.removedCues],
    ['skipped', c.skipped],
    ['untranslated', c.untranslated],
    ['cached', c.cached],
    ['copies', c.copies],
    ['toAi', c.toTranslate]
  ]
  const known = c.skipped !== undefined && c.untranslated !== undefined
  return {
    file: known ? all.reduce((n, [, count]) => n + (count ?? 0), 0) : null,
    parts: all.flatMap(([stage, count]) => (count ? [{ stage, count }] : [])),
    ...(cleanup?.changedCues ? { changed: cleanup.changedCues } : {})
  }
}

/**
 * The same count for a finished translation, with what the job really took from the cache (it may
 * differ from the estimate). `null` when the job did not record enough to add up.
 */
export function resultFunnel(result: JobResult): LineFunnel | null {
  const { cache, preflight } = result
  if (!preflight || cache?.copies === undefined) return null
  return lineFunnel(
    {
      ...preflight.lines,
      cached: cache.hits,
      copies: cache.copies,
      toTranslate: cache.misses - cache.copies
    },
    result.cleanup ?? preflight.cleanup
  )
}
