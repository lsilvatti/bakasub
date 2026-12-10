import type { DiagnosticCode, ItemRef } from './diagnostics'
import { nodeRaw } from './nodes'
import { classify, type SkipReason, type UntranslatedReason } from './segmentation/segmenter'
import type { Cue, FormatId, Item, SubtitleDocument } from './types'

export type CoverageReason = SkipReason | UntranslatedReason

export interface CoverageEntry {
  readonly ref: ItemRef
  /** `skipped` is benign (nothing to translate); `untranslated` leaves source-language content. */
  readonly status: 'skipped' | 'untranslated'
  readonly severity: 'info' | 'warn'
  readonly reason: CoverageReason
  /** Parameters for UI localization; the main process never sends localized text. */
  readonly params: Readonly<Record<string, string | number>>
  readonly location: {
    readonly line: number
    readonly endLine: number
    readonly startMs?: number
    readonly endMs?: number
  }
  /** Up to 120 characters with visible line breaks and control chars; raw text is loaded on demand. */
  readonly excerpt: string
  readonly outcome: 'kept-original' | 'omitted'
  readonly cause?: DiagnosticCode
  readonly actions: readonly ('edit-raw' | 'ignore')[]
}

export interface CoverageReport {
  readonly totals: {
    readonly cues: number
    readonly blocks: number
    readonly translatable: number
    readonly skipped: number
    readonly untranslated: number
  }
  readonly byReason: Readonly<Partial<Record<CoverageReason, number>>>
  /** `untranslated` first (requires user attention), then `skipped`, in document order. */
  readonly entries: readonly CoverageEntry[]
  /** `true` when `entries` was truncated by `maxEntries` (totals remain complete). */
  readonly truncated: boolean
}

export interface CoverageOptions {
  /** Defaults to 500. */
  maxEntries?: number
  /** Must match the export option; determines `outcome` for unparsed blocks. */
  unparsed?: 'keep' | 'drop'
  /** Cues the LLM failed to translate (from `translateDocument`); overrides classification. */
  failures?: readonly {
    cueId: number
    reason: 'UNTRANSLATED_VALIDATION_FAILED' | 'UNTRANSLATED_CONTENT_FILTERED'
  }[]
}

export const EXCERPT_MAX = 120

/** Renders C0/DEL control characters visibly (␀, ␉…). */
export function visibleControls(raw: string): string {
  // eslint-disable-next-line no-control-regex
  return raw.replace(/[\u0000-\u001f\u007f]/g, (c) =>
    String.fromCharCode(0x2400 + (c.charCodeAt(0) % 0x80))
  )
}

function excerptOf(raw: string): string {
  const visible = visibleControls(raw.replace(/\r\n|\r|\n/g, ' ⏎ '))
  const chars = [...visible]
  return chars.length > EXCERPT_MAX ? chars.slice(0, EXCERPT_MAX - 1).join('') + '…' : visible
}

const UNPARSEABLE_CAUSE: Readonly<Record<FormatId, DiagnosticCode>> = {
  srt: 'SRT_UNPARSEABLE_BLOCK',
  vtt: 'VTT_UNPARSEABLE_BLOCK',
  ass: 'ASS_UNPARSEABLE_EVENT',
  ssa: 'ASS_UNPARSEABLE_EVENT'
}

function cueRaw(cue: Cue<unknown>): string {
  return cue.nodes.map(nodeRaw).join('')
}

function toEntry(
  item: Item<unknown>,
  format: SubtitleDocument<unknown>['format'],
  opts: CoverageOptions,
  failures: ReadonlyMap<number, UntranslatedReason>
): CoverageEntry | null {
  const failure = item.kind === 'cue' ? failures.get(item.id) : undefined
  const c: ReturnType<typeof classify> = failure
    ? { status: 'untranslated', reason: failure }
    : classify(item)
  if (c.status === 'translatable') return null

  const base = {
    status: c.status,
    severity: c.status === 'skipped' ? ('info' as const) : ('warn' as const),
    reason: c.reason,
    params: ('params' in c && c.params ? c.params : {}) as Record<string, string>
  }

  if (item.kind === 'unparsed') {
    return {
      ...base,
      ref: { kind: 'block', blockIndex: item.blockIndex },
      location: { line: item.line, endLine: item.endLine },
      excerpt: excerptOf(item.raw),
      outcome: opts.unparsed === 'drop' ? 'omitted' : 'kept-original',
      cause: UNPARSEABLE_CAUSE[format],
      actions: c.status === 'skipped' ? ['ignore'] : ['edit-raw', 'ignore']
    }
  }

  return {
    ...base,
    ref: { kind: 'cue', cueId: item.id },
    location: {
      line: item.line,
      endLine: item.endLine,
      startMs: item.start.ms,
      endMs: item.end.ms
    },
    excerpt: excerptOf(cueRaw(item)),
    outcome: 'kept-original',
    cause: c.reason === 'UNTRANSLATED_MARKER_COLLISION' ? 'SEG_MARKER_COLLISION' : undefined,
    actions: c.status === 'skipped' ? ['ignore'] : ['edit-raw', 'ignore']
  }
}

/** Preflight coverage report: what will NOT be translated, where, and why. Pure over the document. */
export function analyzeCoverage(
  doc: SubtitleDocument<unknown>,
  opts: CoverageOptions = {}
): CoverageReport {
  const maxEntries = opts.maxEntries ?? 500
  const failures = new Map<number, UntranslatedReason>(
    (opts.failures ?? []).map((f) => [f.cueId, f.reason])
  )
  const untranslated: CoverageEntry[] = []
  const skipped: CoverageEntry[] = []
  const byReason: Partial<Record<CoverageReason, number>> = {}
  let cues = 0
  let blocks = 0
  let translatable = 0

  doc.items.forEach((item) => {
    if (item.kind === 'cue') cues++
    else blocks++
    const entry = toEntry(item, doc.format, opts, failures)
    if (!entry) {
      translatable++
      return
    }
    byReason[entry.reason] = (byReason[entry.reason] ?? 0) + 1
    ;(entry.status === 'untranslated' ? untranslated : skipped).push(entry)
  })

  const all = [...untranslated, ...skipped]
  return {
    totals: {
      cues,
      blocks,
      translatable,
      skipped: skipped.length,
      untranslated: untranslated.length
    },
    byReason,
    entries: all.slice(0, maxEntries),
    truncated: all.length > maxEntries
  }
}
