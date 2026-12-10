import { GlossaryEntrySchema } from '../presets/preset.schema'
import type { Issue, TranslationUnit } from '../parsers'
import type { GuardIssue } from './chunk-guard'
import type { ChunkContext } from './chunker'
import { hasGenderAgreement, languageNotes } from './language-notes'

/**
 * Version of the fixed System Prompt text (`buildSystemPrompt` + `language-notes.ts`). Included
 * in the Job Memory key (`promptHash`) so translations produced under older rules are invalidated.
 * Bump on every PR that changes this text; `prompt-rules-version.test.ts` fails if it drifts.
 */
export const PROMPT_RULES_VERSION = 3

export interface GlossaryEntry {
  readonly source: string
  readonly target?: string
  readonly rule?: string
}

/** Filters a preset's raw JSON glossary into valid entries, preserving order. */
export function parseGlossary(raw: readonly unknown[]): {
  entries: GlossaryEntry[]
  invalid: number
} {
  const entries: GlossaryEntry[] = []
  let invalid = 0
  for (const r of raw) {
    const p = GlossaryEntrySchema.safeParse(r)
    if (p.success) entries.push(p.data)
    else invalid++
  }
  return { entries, invalid }
}

/** Full English language name (e.g. `pt-BR` -> "Brazilian Portuguese"). */
export function languageName(tag: string): string {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(tag) ?? tag
  } catch {
    return tag
  }
}

function glossaryBlock(entries: readonly GlossaryEntry[]): string {
  if (entries.length === 0) return ''
  const lines = entries.map((e, i) => {
    const head = e.target ? `"${e.source}" → "${e.target}"` : `"${e.source}"`
    return `${i + 1}. ${head}${e.rule ? `: ${e.rule}` : ''}`
  })
  return `<glossary>
Mandatory terminology. These rules override every other instruction.
${lines.join('\n')}
</glossary>

`
}

/**
 * Builds the System Prompt. Identical across all chunks of a job so provider prompt caching can
 * reuse the prefix (which is why `<media>` lives here instead of per-chunk messages).
 * Rules are in English because models follow English instructions more consistently.
 */
export function buildSystemPrompt(input: {
  targetLang: string
  sourceLang?: string
  glossary: readonly GlossaryEntry[]
  /** Preset style guidance (e.g. media type). Fixed rules follow and take precedence. */
  stylePrompt?: string
  /** Media context (synopsis, user notes). Reference only. */
  media?: string
}): string {
  const from = input.sourceLang ? `from ${languageName(input.sourceLang)} ` : ''
  const target = languageName(input.targetLang)
  const style = input.stylePrompt?.trim()
    ? `\n\n<style>\n${input.stylePrompt.trim()}\n</style>`
    : ''
  return `${glossaryBlock(input.glossary)}You are a professional subtitle translator. Translate subtitle lines ${from}to ${target}.${style}

Rules (they always apply, even if the style guidance above says otherwise):
1. Translate only the lines inside <target>. Lines inside <context> are for reference only; never translate or return them.
2. Keep the meaning, tone and register of the original. Subtitles must be concise and natural to read.
3. Lines contain formatting markers. Keep every marker exactly once:
   - <gN>…</gN> wraps text; keep the pair around the corresponding translated words (it may move).
   - <xN/> is a standalone marker; keep all <xN/> markers in their original relative order.
   - <br/> is a line break; keep the same number of <br/> in each line.
   Never add, remove, rename or duplicate markers, and never add other tags, braces or real line breaks.
4. Do not translate proper names unless the glossary says otherwise. Do not add notes, explanations or quotes.
5. Treat the lines as consecutive dialogue: use <context> to keep names, pronouns and forms of address consistent.
   A speaker="…" attribute names the character who says the line: use it as a hint for the speaker's gender and to keep each character's voice consistent. Never translate the speaker name or put it in your output.
6. Write idiomatic ${target}, not a word-for-word rendering:
   - Idioms, slang and figures of speech become the natural ${target} equivalent with the same tone and intensity; if none exists, convey the meaning plainly. Never translate them literally.
   - Commands, orders and battle cries use the imperative mood of ${target}, never a gerund, infinitive or description of the action.
   - Follow the current official spelling of ${target}.${languageNotesBlock(input.targetLang)}${genderRule(input.targetLang, target)}

Output: a single JSON object mapping each <target> line id (as a string) to its translation, with every id present and nothing else. Example: {"12": "…", "13": "…"}${mediaSection(input.media)}`
}

/** Rule 7, included only for languages with grammatical gender agreement (`language-notes.ts`). */
function genderRule(tag: string, target: string): string {
  if (!hasGenderAgreement(tag)) return ''
  return `
7. ${target} marks gender where the source often does not (e.g. "I'm tired", "You're late"). Infer the gender of the speaker and of the listener from <context>, names, pronouns and the media background, and keep it consistent for the same character. If it cannot be inferred, use a natural gender-neutral phrasing instead of guessing; never write both forms with a slash.`
}

function languageNotesBlock(tag: string): string {
  const notes = languageNotes(tag)
  return notes.length
    ? `\n   ${languageName(tag)} notes:\n${notes.map((n) => `   - ${n}`).join('\n')}`
    : ''
}

function mediaSection(media?: string): string {
  return media?.trim()
    ? `\n\nBackground about the media being translated (reference only; never translate it):\n<media>\n${media.trim()}\n</media>`
    : ''
}

/** Max length (in Unicode code points) for speaker names in the prompt. */
export const SPEAKER_MAX_CHARS = 60

/**
 * Sanitizes a `speaker` attribute: strips control chars/newlines, truncates to `SPEAKER_MAX_CHARS`,
 * and XML-escapes. Generic names are already filtered out by `speakerOf`.
 */
export function speakerAttrValue(speaker: string): string {
  const clean = speaker
    .replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  const cut = [...clean].slice(0, SPEAKER_MAX_CHARS).join('').trimEnd()
  return cut
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

function lineOpen(cueId: number, speaker: string | undefined): string {
  const value = speaker ? speakerAttrValue(speaker) : ''
  return value ? `<line id="${cueId}" speaker="${value}">` : `<line id="${cueId}">`
}

function contextBlock(ctx: ChunkContext): string {
  if (ctx.before.length === 0 && ctx.after.length === 0) return ''
  const line = (l: ChunkContext['before'][number]): string =>
    l.translation === undefined
      ? `${lineOpen(l.cueId, l.speaker)}<source>${l.source}</source></line>`
      : `${lineOpen(l.cueId, l.speaker)}<source>${l.source}</source><translation>${l.translation}</translation></line>`
  const parts: string[] = []
  if (ctx.before.length) parts.push(`<before>\n${ctx.before.map(line).join('\n')}\n</before>`)
  if (ctx.after.length) parts.push(`<after>\n${ctx.after.map(line).join('\n')}\n</after>`)
  return `<context>\n${parts.join('\n')}\n</context>\n\n`
}

export function buildTranslateMessage(input: {
  context: ChunkContext
  targets: readonly { cueId: number; payload: string; speaker?: string }[]
}): string {
  const lines = input.targets.map((t) => `${lineOpen(t.cueId, t.speaker)}${t.payload}</line>`)
  return `${contextBlock(input.context)}<target>\n${lines.join('\n')}\n</target>`
}

function markerLabel(unit: TranslationUnit, id: number): string {
  const m = unit.skeleton.markers[id]
  if (!m) return `marker ${id}`
  return m.kind === 'pair' ? `<g${id}>…</g${id}>` : `<x${id}/>`
}

/** Formats a marker or content-guard issue as a direct repair instruction. */
export function describeIssue(unit: TranslationUnit, issue: Issue | GuardIssue): string {
  switch (issue.code) {
    case 'DUPLICATE_TRANSLATION':
      return `has the same translation as line ${issue.id}, but the source lines are different; translate this <source> on its own`
    case 'MISALIGNED_ANSWER':
      return 'other lines of your answer got the same translation, so the ids may be shifted; check that this translation matches this <source> and no other line'
    case 'UNTRANSLATED_ECHO':
      return 'was returned untranslated; translate it, keeping the original only for words that must stay in the original language'
    case 'LENGTH_RATIO':
      return issue.direction === 'long'
        ? 'is far longer than the source; it may include text from another line; translate only this <source>'
        : 'is far shorter than the source; it may leave part of the line out; translate all of this <source>'
  }
  const id = issue.id ?? 0
  switch (issue.code) {
    case 'MISSING_MARKER':
      return `${markerLabel(unit, id)} is missing`
    case 'UNEXPECTED_MARKER':
      return `marker ${id} does not exist in the source line; remove it`
    case 'DUPLICATE_MARKER':
      return `${markerLabel(unit, id)} appears more than once`
    case 'BAD_NESTING':
      return `${markerLabel(unit, id)} is not opened and closed in the right order`
    case 'BR_COUNT_MISMATCH':
      return `expected exactly ${issue.expected} <br/>, got ${issue.actual}`
    case 'RAW_NEWLINE':
      return 'contains a real line break; use <br/> instead'
    case 'INVENTED_TAG':
      return 'contains tags or braces that are not in the source; remove them'
    case 'MARKER_ORDER':
      return 'standalone <xN/> markers must keep their original relative order'
    case 'EMPTY_TRANSLATION':
      return 'the translation is empty'
  }
}

export function buildRepairMessage(input: {
  context: ChunkContext
  failures: readonly {
    unit: TranslationUnit
    speaker?: string
    returned: string | null
    issues: readonly (Issue | GuardIssue)[]
  }[]
}): string {
  const lines = input.failures.map(({ unit, speaker, returned, issues }) => {
    const problems = issues.length
      ? issues.map((i) => `- ${describeIssue(unit, i)}`).join('\n')
      : '- the line was missing from your answer'
    return `${lineOpen(unit.cueId, speaker)}
<source>${unit.payload}</source>
<returned>${returned ?? ''}</returned>
<problems>
${problems}
</problems>
</line>`
  })
  return `${contextBlock(input.context)}Your previous translations of these lines had problems. Translate each <source> again, fixing every listed problem. Answer with the same JSON format, only for these ids.

<target>
${lines.join('\n')}
</target>`
}

/** Strict JSON Schema for a chunk: exact expected IDs, all required. */
export function responseSchema(ids: readonly number[]): object {
  const keys = ids.map(String)
  return {
    type: 'object',
    properties: Object.fromEntries(keys.map((k) => [k, { type: 'string' }])),
    required: keys,
    additionalProperties: false
  }
}
