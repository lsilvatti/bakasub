import type { JobResult, PreflightEstimate } from '@shared/ipc-contract'

/** Where the lines of a file go, in the order the screens show them. */
export type LineStage = 'skipped' | 'untranslated' | 'cached' | 'copies' | 'toAi'

export interface LineFunnel {
  /** Lines in the file; `null` when the job did not record the ones left out. */
  file: number | null
  /** Only the stages with at least one line; with `file` known, they add up to it. */
  parts: readonly { stage: LineStage; count: number }[]
}

type Counts = Pick<
  PreflightEstimate['lines'],
  'cached' | 'copies' | 'toTranslate' | 'skipped' | 'untranslated'
>

/** The single line count of a translation (confirmation, batch review). */
export function lineFunnel(c: Counts): LineFunnel {
  const all: readonly [LineStage, number | undefined][] = [
    ['skipped', c.skipped],
    ['untranslated', c.untranslated],
    ['cached', c.cached],
    ['copies', c.copies],
    ['toAi', c.toTranslate]
  ]
  const known = c.skipped !== undefined && c.untranslated !== undefined
  return {
    file: known ? all.reduce((n, [, count]) => n + (count ?? 0), 0) : null,
    parts: all.flatMap(([stage, count]) => (count ? [{ stage, count }] : []))
  }
}

/**
 * The same count for a finished translation, with what the job really took from the cache (it may
 * differ from the estimate). `null` when the job did not record enough to add up.
 */
export function resultFunnel(result: JobResult): LineFunnel | null {
  const { cache, preflight } = result
  if (!preflight || cache?.copies === undefined) return null
  return lineFunnel({
    ...preflight.lines,
    cached: cache.hits,
    copies: cache.copies,
    toTranslate: cache.misses - cache.copies
  })
}
