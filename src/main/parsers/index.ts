/** Public parser API. Everything here is pure (no `electron` dependency) and runs in plain Node. */
export { decodeSubtitle, metaFromText, type DecodedSubtitle } from './decode/subtitle-decoder'
export { srtFormat, type SrtCueData } from './srt'
export { assFormat, ssaFormat, type AssCueData } from './ass'
export { vttFormat, type VttCueData } from './vtt'
export { SubtitleParseError } from './core/format'
export type { InlineLexer, RepairOptions, RepairResult, SubtitleFormat } from './core/format'
export { cuePlainText, normalizeForHash } from './core/plain-text'
export { cleanDocument } from './cleanup'
export type { CleanupOptions, CleanupReport, CleanupResult } from './cleanup'
export { isGenericActor, speakerOf } from './core/speaker'
export { FIX_POLICY } from './core/diagnostics'
export type { AppliedFix, Diagnostic, DiagnosticCode } from './core/diagnostics'
export {
  classify,
  toTranslationUnit,
  type Classification,
  type TranslationUnit
} from './core/segmentation/segmenter'
export {
  applyTranslation,
  validateTranslation,
  type ApplyResult
} from './core/segmentation/reinject'
export type { Issue, IssueCode } from './core/segmentation/validator'
export { tokenizePayload, type Token } from './core/segmentation/payload-codec'
export {
  EXCERPT_MAX,
  visibleControls,
  analyzeCoverage,
  type CoverageEntry,
  type CoverageReport,
  type CoverageReason
} from './core/coverage'
export type { Cue, Item, Node, SubtitleDocument, UnparsedBlock } from './core/types'
