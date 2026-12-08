# Subtitle parsing

Everything lives in `src/main/parsers/` and is **pure** (no `electron` import), so it runs in plain Node and under vitest. Public API: `src/main/parsers/index.ts`. Formats: **SRT**, **ASS/SSA** and **WebVTT** (`srt/`, `ass/` and `vtt/` reuse `core/` and add only a scanner, an inline lexer, a parser and a serializer). Image-based subtitles (PGS, VobSub, DVB) are **out of scope**: they would need OCR.

Parsers only take text apart and put it back together. They know nothing about LLMs, the database or IPC.

```
bytes ──► decodeSubtitle ──► text + DocumentMeta
text  ──► srtFormat.parse | assFormat.parse | vttFormat.parse ──► SubtitleDocument (cues + unparsed blocks + diagnostics)
cue   ──► toTranslationUnit ──► payload (text + markers) + skeleton
LLM   ──► applyTranslation(cue, unit, translated, lexInline) ──► new Cue | Issue[]
doc   ──► srtFormat.serialize (exact)  |  srtFormat.serializeRepaired (safe fixes)
doc   ──► analyzeCoverage ──► what will NOT be translated, where and why
doc   ──► cleanDocument ──► optional removal of hearing-impaired content, style tags and emoji (SRT/VTT)
```

```ts
const { text, meta } = decodeSubtitle(buffer)
const doc = srtFormat.parse(text, meta) // throws SubtitleParseError only for empty input / no valid cue
for (const item of doc.items) {
  if (item.kind !== 'cue') continue
  const unit = toTranslationUnit(item) // null => do not send to the LLM
}
const { text: out, applied } = srtFormat.serializeRepaired(doc) // export for mkvmerge
```

## Decoder (`decode/`)

Order: BOM (UTF-8, UTF-16 LE/BE) → strict UTF-8 → `chardet` restricted to an allowlist, defaulting to `windows-1252` (Latin-1 and friends are decoded as windows-1252, which is a superset). Decoding uses the native `TextDecoder` with `ignoreBOM: true`, so a stray U+FEFF is preserved instead of silently dropped. It never throws: the worst case is `windows-1252` with low `meta.confidence`, which the UI must surface. The parser only sees a `string`; BOM, encoding and EOL style travel in `DocumentMeta`. Output is always UTF-8 (the BOM is re-added if the input had it).

`mkvextract` writes `.srt` files **with a UTF-8 BOM**; the decoder strips it into `meta.bom`.

## AST (`core/types.ts`)

- `Node` = `TextNode | TagNode | LineBreakNode`. `TagNode.raw` keeps the exact source; `kind` is `open | close | override`.
- `TextNode.value` is the logical text (what the LLM and the hash see). Formats that escape text (WebVTT) also set `TextNode.raw` on **every** original node; nodes created by a translation have no `raw`, and the format's serializer escapes their `value` (`nodesRaw(nodes, escapeText)`). SRT and ASS never set `raw`.
- `Cue<F>`: `id` (document ordinal, **not** the file index), `start`/`end` (`{ ms, raw }`), `nodes`, `leading`, `line`/`endLine`, and `format: F` (lossless, format-specific data; for SRT: index line, timing line, EOLs, extras).
- `Cue.style?` / `Cue.actor?`: ASS/SSA `Style` and `Name` columns (`undefined` in SRT or when empty). `speakerOf(actor)` (`core/speaker.ts`) is the single place that decides whether an actor is a real speaker (generic values such as `Default`, `NTP`, `Main`, `Signs` and values without letters are dropped); the prompt sends it as `speaker="…"` (see [`llm.md`](./llm.md#prompt)) and it is part of the Job Memory context hash (see [`job-memory.md`](./job-memory.md#context-hash-context-hashts)).
- `UnparsedBlock`: raw text the scanner could not classify (`orphan-text | bad-timing | empty-block | bad-event`).
- `SubtitleDocument`: `items`, `trailing`, `meta`, `diagnostics`. Everything is immutable.

### Round-trip invariant

`serialize(parse(s)) === s`, byte for byte, for **any** input including malformed files. Each item owns the raw text _before_ it (`leading`: the previous line's EOL plus blank lines); the last EOL lives in `document.trailing`. Verified with fast-check over generated documents (random EOLs, whitespace, glued cues, garbage) and arbitrary binary strings.

## SRT

### Scanner (`srt/block-scanner.ts`)

Anchored on the timing line (`-->`), not on blank lines, which is what makes recovery possible:

- A cue starts at a valid timing line; a digits-only line right before it is the index.
- Text ends at a blank line (whitespace-only counts), another timing line, or an index+timing pair (glued cues).
- Non-blank lines outside any cue form an `UnparsedBlock`: `bad-timing` if it contains `-->`, `empty-block` for a lone number, `orphan-text` otherwise.
- Glued case (no blank line before a number-only line + timing): the number is the next cue's index **only if** it equals the previous index + 1. Otherwise it stays as text of the previous cue, the next cue has no index and `SRT_AMBIGUOUS_INDEX` (warn, report) is raised. With a blank line before it, any number is an index.
- A blank line inside a cue ends it; the continuation becomes an orphan block (reported, never silently merged).

### Timing (`srt/timing-line.ts`)

Tolerates `.` for `,`, 1–3 digit hours/fractions, missing fraction, any spacing around `-->`, and trailing coordinates (`X1:… Y2:…`). Fractions are integer milliseconds (`,5` = 5 ms, as ffmpeg/libass do). Lines that cannot be read yield `null` (→ `bad-timing` block).

### Inline lexer (`srt/inline-lexer.ts`)

| Becomes            | Rule                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------ |
| `Tag` (open/close) | whitelist `i b u s font c v lang` (case-insensitive, attributes kept in `raw`)             |
| `Tag` (override)   | `{…}` containing a backslash, e.g. `{\an8}`                                                |
| `LineBreak`        | each EOL, with its real `\n`/`\r\n`/`\r`                                                   |
| `Text`             | everything else: `<3`, `a < b`, `<Name>`, `<br>`, `{laughs}`, and HTML entities (kept raw) |

### Diagnostics (`core/diagnostics.ts`)

`FIX_POLICY` is the single table for parser, serializer and UI. `auto` = fixed by `serializeRepaired`; `report` = never changed automatically.

| Code                                                              | Severity           | Fix                              |
| ----------------------------------------------------------------- | ------------------ | -------------------------------- |
| `SRT_INDEX_MISSING` / `_DUPLICATE` / `_GAP`                       | info / warn / info | auto (renumbered 1..N)           |
| `SRT_TIME_DOT_SEPARATOR`, `SRT_TIME_PADDING`, `SRT_ARROW_SPACING` | info               | auto                             |
| `SRT_MISSING_BLANK_LINE`, `SRT_EOL_MIXED`, `SRT_TRAILING_WS`      | info/warn          | auto                             |
| `SRT_END_BEFORE_START`, `SRT_OVERLAP`                             | warn               | report                           |
| `SRT_EMPTY_CUE`                                                   | info               | report                           |
| `SRT_TIMING_EXTRAS` (coordinates), `SRT_UNPARSEABLE_BLOCK`        | warn               | report                           |
| `SRT_AMBIGUOUS_INDEX`                                             | warn               | report                           |
| `ASS_EOL_MIXED`                                                   | warn               | auto                             |
| `ASS_TIME_FORMAT`                                                 | info               | report                           |
| `ASS_END_BEFORE_START`, `ASS_FORMAT_MISSING`                      | warn               | report                           |
| `ASS_UNPARSEABLE_EVENT`                                           | warn               | report                           |
| `VTT_HEADER_MISSING`, `VTT_TIME_FORMAT`, `VTT_MISSING_BLANK_LINE` | info               | auto                             |
| `VTT_ARROW_IN_TEXT`, `VTT_EOL_MIXED`                              | warn               | auto                             |
| `VTT_END_BEFORE_START`, `VTT_UNPARSEABLE_BLOCK`                   | warn               | report                           |
| `VTT_EMPTY_CUE`                                                   | info               | report                           |
| `SEG_MARKER_COLLISION`                                            | n/a                | report (raised through coverage) |

Diagnostics carry `code` + `params` only. The Main process never sends localized text.

### Repaired serializer (`srt/srt-repair.ts`)

Applies only `auto` fixes and returns `{ text, applied }` (one `AppliedFix` per occurrence). Timing is regenerated from `ms` (`HH:MM:SS,mmm`), keeping coordinates with normalized spacing; indexes become the position among the output cues (1..N); items are separated by exactly the existing blank lines or one if missing; EOLs become the dominant one; trailing spaces/tabs are stripped (including "blank" lines made of spaces). `{ unparsed: 'keep' | 'drop' }` (default `keep`): `drop` removes unparsed blocks and records each one. Idempotent, and never changes any `ms`.

## ASS / SSA (`ass/`)

One module for both dialects: `doc.format` is `'ssa'` when `ScriptType: v4.00` (no `+`) or, without `ScriptType`, a `[V4 Styles]` section exists; otherwise `'ass'`. `assFormat` and `ssaFormat` share the implementation; the real dialect always comes from the content.

- **Structure (lossless).** Only `Dialogue:` lines inside `[Events]` become `Cue`s. Everything else (Script Info, styles, `Comment:`, fonts, `;`, blank lines) is raw trivia in `leading`/`trailing`. `mkvextract` output (UTF-8 BOM, CRLF, `Comment:` events moved before all `Dialogue:`) is handled and round-trips exactly.
- **Columns** come from the `[Events]` `Format:` line (any order, `Text` must be last; SSA `Marked` is read as `Layer`). Missing/unusable `Format:` falls back to the standard columns with `ASS_FORMAT_MISSING`. `Text` is everything after the (N-1)-th comma, so commas in the text are safe.
- **`AssCueData`**: `prefix` (raw line up to the comma before `Text`, so exact serialization is `prefix + text`), `layer`, `marginL/R/V`, `effect` (trimmed strings). `Style`/`Name` go to `Cue.style`/`Cue.actor`.
- **Time** `H:MM:SS.cc` → ms; other readable forms (1 or 3 fraction digits, missing fraction, padding spaces) are accepted and reported (`ASS_TIME_FORMAT`), never rewritten. Unreadable time or too few columns → `UnparsedBlock` with reason `bad-event` (verbatim, `ASS_UNPARSEABLE_EVENT`).
- **Inline lexer** (`ass/inline-lexer.ts`):

| Becomes            | Rule                                                                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------------ |
| `Tag` (override)   | every `{…}`, including comment blocks without a backslash (libass hides them, unlike SRT's `{laughs}`) |
| `Tag` (open/close) | a block holding **only** `\i \b \u \s` with `0`/`1` (`{\i1}` opens, `{\i0}` closes) → `<gN>` pair      |
| `LineBreak`        | `\N` and `\n` (`raw` keeps the two characters)                                                         |
| `Text`             | everything else; `\h` stays literal; `{` without `}` is text                                           |

- **Never sent to the LLM** (decided by `classify()` from the tags, so `core/` stays format-agnostic): vector drawings (`\p1`…; not `\pos`/`\p0`) → `SKIPPED_DRAWING` (info); karaoke (`\k \kf \ko \K`) → `UNTRANSLATED_KARAOKE` (warn); unreadable events → `UNTRANSLATED_BAD_EVENT`.
- **Repair** (`ass-repair.ts`) only unifies EOL to the dominant one (`ASS_EOL_MIXED`); `unparsed: 'drop'` removes only the bad event's line: its `leading` (script header, `[V4+ Styles]`, `[Fonts]`, `Format:`, `Comment:`, `;` lines) carries over to the next item, or to `trailing` when none is left, with the line's own EOL removed so no blank line appears (property test: the output equals the input minus those lines). Everything else is report-only and there is no trimming (trailing spaces in `Text` may be meaningful).
- **Translation validation** is stricter than SRT in two ways, in both formats: loose markers `<xN/>` must keep their original relative order (`MARKER_ORDER`: overrides are positional), and a `\N`/`\n` written by the model counts as a raw newline.
- Tests use synthetic fixtures; real files should only be used locally and never committed.

## WebVTT (`vtt/`)

- **Structure (lossless).** The file is split into blocks by blank lines. The `WEBVTT` header block and `NOTE`/`STYLE`/`REGION` blocks are raw trivia in the next item's `leading` (or `trailing`); they never become items. A block with a timing line is a cue: the line right before the timing is the identifier, and lines before the identifier become an `orphan-text` block. A block without a valid timing is `bad-timing` (contains `-->`) or `orphan-text`.
- **Glued cues** follow the spec parser: inside a block, lines before a later timing line belong to the **previous** cue's text, and the new cue has no identifier (`VTT_MISSING_BLANK_LINE`). Whitespace-only lines are treated as separators but reported, because the spec does not consider them blank.
- **`VttCueData`**: `identifier` (`{ raw, eol }` or `null`), `timingRaw`, `timingEol`, `settings` (cue settings such as ` align:start line:0`, kept raw with the leading space).
- **Timing** (`vtt/timing-line.ts`): `mm:ss.ttt` or `hh:mm:ss.ttt`. Tolerates a comma (SRT style), 1–3 digit fractions (integer ms, as in SRT), missing fraction and odd spacing around `-->`; all of these raise `VTT_TIME_FORMAT`. Settings must be separated by whitespace.
- **Inline lexer** (`vtt/inline-lexer.ts`):

| Becomes            | Rule                                                                                                                                                                   |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Tag` (open/close) | whitelist `c i b u v lang ruby rt` (classes like `<c.yellow>` and annotations kept in `raw`)                                                                           |
| `Tag` (override)   | inner timestamps `<00:01.500>` (name `timestamp`; sent as `<xN/>`, never paired)                                                                                       |
| `LineBreak`        | each EOL                                                                                                                                                               |
| `Text`             | everything else; entities `&amp; &lt; &gt; &nbsp; &lrm; &rlm; &quot; &apos;` and `&#N;`/`&#xH;` are **decoded** into `value` (raw kept); unknown entities stay literal |

- **Speaker**: the annotation of the first `<v Name>` (with or without classes) goes to `Cue.actor`; the tag itself is a marker, so the name never reaches the LLM as text (it reaches it only as the `speaker` attribute of the line).
- **Escaping**: text produced by a translation is escaped on output (`&` `<` `>` and the decoded NBSP/LRM/RLM become entities), so a model that writes `-->` or `<3` can never break the file. A source and an SRT file with the same sentence share Job Memory entries, because the payload carries decoded text.
- **Repair** (`vtt-repair.ts`): inserts the missing `WEBVTT` header; regenerates non-canonical timestamps (keeping hours if they were written, and the settings); separates glued cues with a blank line and empties whitespace-only lines, except for a cue glued to orphan lines of the same block (separating it would turn its identifier into trivia, e.g. `NOTE x`); rewrites a raw `-->` in cue text as `--&gt;` (same rendering, valid cue); unifies EOLs. `unparsed: 'drop'` removes unparsed blocks and keeps the trivia before them. Idempotent, and the result reparses without `auto` diagnostics (property test).
- **Pipeline**: `S_TEXT/WEBVTT` tracks are extractable and translatable (`mkvextract` writes `.vtt`), `.vtt` files are accepted by `translate` and `mux`, and the output keeps the source format (`mkvmerge` muxes WebVTT natively).

## Cleanup before translation (`cleanup/`)

`cleanDocument(doc, options)` is a pure function over the AST that returns `{ doc, report: { removedCues, changedCues } }`. `translate` and `pipeline` jobs call it when their spec has `cleanup` ([`jobs.md`](./jobs.md#subtitle-cleanup-cleanup)).

```ts
const { doc: clean, report } = cleanDocument(doc, {
  hearingImpaired: true,
  keepLyrics: true, // only meaningful together with hearingImpaired
  removeTags: true,
  removeEmoji: true
})
```

Only `srt` and `vtt` are processed. ASS/SSA, all options off, or nothing to clean return **the same document object**. The input is never mutated.

| Option        | SRT                                                                                                                                                                              | WebVTT                                                                                                                                                                                      |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `removeTags`  | removes `i b u s font c v lang` and style overrides; keeps `\an`, `\a` and `\pos`, rewriting mixed blocks (`{\an8\i1}` → `{\an8}`)                                               | removes `c i b u v lang ruby rt`, inner timestamps and the content of `<rt>` (an `<rt>` without `</rt>` or `</ruby>` only loses the tag); cue settings, `STYLE` blocks and `Cue.actor` stay |
| `removeEmoji` | removes grapheme clusters shown as emoji: `Emoji_Presentation` (flags, joined sequences, skin tones), keycaps, pictographs followed by U+FE0F. `♪ ♫ ♥ © ® ™` stay without U+FE0F | same, applied to the decoded text (`&#x1F600;` is removed too)                                                                                                                              |

Rules run in this order: tags, hearing-impaired, emoji.

### Hearing-impaired (`rules/hearing-impaired/`)

Same behaviour for SRT and WebVTT. It reads the cue as plain text (text nodes plus `\n` per line break), so a stretch can cross lines and tags; only text is cut, never a tag or a line break. Steps:

1. **Delimiters** (`delimiters.ts`): `[]`, `()`, `{}` without a backslash inside, `（）`, `［］` and `【】`, delimiters included, nested pairs too, even when they hold notes. An opener without its closer (or the reverse) stays. Parentheses of an emoticon standing on its own (`:(`, `;)`, `:-(`) do not count. A `[…]` or `(…)` at the start of a line (after a dialogue dash or other removed stretches) also takes a following colon (`[Man]: Hi` → `Hi`); any other colon stays.
2. **Lyrics** (`lyrics.ts`), only with `keepLyrics` off. Consecutive `♪`/`♫` (`♪♪`, `♪ ♪`) count as one mark. With two or more marks on a line, the text between each pair goes (and whatever follows an unpaired one). A line with a single mark goes whole; when one line opens with a mark and a later one ends with a mark, the lines between them go too.
3. **Speaker labels** (`labels.ts`): at the start of a line, optionally after a dialogue dash, an uppercase name with at least two letters (digits, spaces and `. , ' ’ # & -` allowed) followed by a colon and then a space or the end of the line. Lines with a note are skipped. A label stays when the name is `PS`, `OBS`, `NOTE`, `NOTA`, `WARNING`, `AVISO` or `ATENÇÃO` (dots and spaces ignored), or when what follows the colon (the rest of the line or, for a label alone on its line, the next line) is entirely uppercase (`I TOLD HIM: NO`). The whole rule is skipped when most cues with letters are entirely uppercase (`uppercase.ts`), measured on the text left by the other rules, so descriptions about to be removed do not count.
4. **Dialogue** (`dialogue.ts`): a person's turn starts at a dash (`--` and `-5` do not count) and includes the following lines without one. A turn that lost content and has no letter or digit (nor a kept note) goes whole; a dash left alone on a line goes; if only one person remains after a removal, their line loses the dash.

When exactly one label was removed from lines that stay in the cue, the cue belongs to one person (a single turn with speech, and no spoken line before the labelled one), and `speakerOf(cue.actor)` finds no speaker, the label becomes `Cue.actor`, which reaches the prompt and the context hash. It exists only in memory: no serializer writes it.

### Changed lines and removed cues

**Changed lines** (physical lines where a rule removed something): adjacent text is merged, empty tag pairs are dropped, runs of spaces/tabs collapse (across tags) and line ends are trimmed. A line left without visible text is dropped and its remaining tags (`{\an8}`, one half of a pair) move to the next line, or to the previous one at the end of the cue. Other lines and cues are not touched.

**Removed cues**: a changed cue leaves the document when it has no visible text, or when a content rule (hearing-impaired, emoji) took something and no letter or digit is left, unless it keeps a note while `hearingImpaired` and `keepLyrics` are on. Tag removal alone keeps `<i>...</i>` as `...`. Remaining cues keep `id`, `line`, `endLine` and timecodes, so references still point to the source file (`id` may have gaps; `repairSrt` numbers the output by position). The text before a removed cue, including the WebVTT header and `NOTE`/`STYLE`/`REGION` blocks, is handed to the next item (or to `trailing`), always followed by a blank line. If every cue is removed the document has none: the caller decides what to do.

**Idempotence.** Rules run until nothing changes, because removing a tag can join text into a new tag or emoji. Changed WebVTT text loses `raw` and is escaped on output. SRT has no escaping, so a line that would become a timing line gets `->` instead of `-->`. Guarantee (property tests): the output of `serializeRepaired` parses again with the timecodes of the kept cues, and cleaning it again changes nothing. The exact `serialize` gives the same guarantee only when the source cues are separated by blank lines.

**Adding a rule**: implement `CleanupRule` (`cleanup/types.ts`). `apply` returns the same array when there is nothing to do, never removes line breaks, and sets `removesContent` when it takes away more than formatting. `spares` names the text that keeps a cue with no letter or digit, and `findings` collects what the rule learned about the cue.

## Segmentation for the LLM (`core/segmentation/`)

Only text reaches the model, plus opaque markers (XLIFF style) so a sentence split by formatting is translated as a sentence:

```text
raw:      {\an8}Olá <i>mundo</i>, tudo bem?
payload:  Olá <g1>mundo</g1>, tudo bem?      (the {\an8} stays in the skeleton)
returned: Hello <g1>world</g1>, how are you?
output:   {\an8}Hello <i>world</i>, how are you?
```

| Marker       | Meaning                                                                                                                              |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------ |
| `<gN>…</gN>` | open/close pair of the same tag, properly nested (stack discipline; a close that does not match the top of the stack stays unpaired) |
| `<xN/>`      | standalone tag: override blocks and unpaired tags                                                                                    |
| `<br/>`      | line break; the n-th `<br/>` maps to the n-th original break (its original EOL)                                                      |

- Leading/trailing tags are **not sent** when they are standalone or when both ends of a pair sit on the edges (fixpoint, so an edge never separates a pair). `<i>A</i>\n<i>B</i>` therefore stays `<g1>A</g1><br/><g2>B</g2>`.
- **Intra-word overrides are not sent either.** An override block with a letter right before and right after it (crossing other glued overrides), e.g. typesetting `Ne{\blur1.5}xt Ti{\blur3}me`, is a per-glyph visual effect: no model can keep a marker inside a word it rewrites (it returned `Próxima Vez` three times, exhausting the repairs). They go to `skeleton.inline` with their segment (text run between two payload markers/`<br/>`) and their relative offset in it. `applyTranslation` puts them back at the same fraction of the translated segment, snapped to the nearest letter–letter boundary and keeping their original order: `Pr{\blur1.5}óxima V{\blur3}ez`. They never cross a marker, and they are kept even if the segment comes back empty. An override next to a space or punctuation stays a regular `<xN/>`.
- **Vertical text is sent as one sentence.** A sign written in a column, one character per break (`{\pos(40.5,1035)}A\Nl\Nl\N\Ny\No\Nu…`), cannot keep its `<br/>` count once translated: the translation has a different number of letters, so it failed `BR_COUNT_MISMATCH` on every repair. When the content between the edge tags holds only text and breaks, every line has at most one visible character (grapheme) and at least 3 lines have one, the payload is the plain sentence (`All you can eat`; an empty line is the space between words) and `skeleton.vertical` keeps the original break node. `skeleton.brs` is empty, so the model must answer without `<br/>` (any `<br/>` is `BR_COUNT_MISMATCH`, a `\N` is `RAW_NEWLINE`). `applyTranslation` collapses whitespace, trims, and writes one grapheme per line with one empty line between words, reusing that break: `R\No\Nd\Ní…\N\Nl\Ni…`. Edge tags (`\pos`, `\fn`…) come back intact. Lines with tags in the middle, or only two single-character lines (`A\NB`), keep the regular path.
- **No escaping.** Text that already looks like a marker (`<g1>`, `</g2>`, `<x3/>`, `<br/>`) makes the cue `UNTRANSLATED_MARKER_COLLISION`: it bypasses the LLM and is reported.
- `validateTranslation`/`applyTranslation` require: every marker exactly once, pairs open-before-close and nested, same `<br/>` count, no raw `\n`/`\r` (a real newline would split the cue), no tags invented by the model (checked with the format's own `lexInline`, injected so `core/` stays format-agnostic), and non-empty text. Marker and word **positions are free**: languages reorder. Issues: `MISSING_MARKER`, `UNEXPECTED_MARKER`, `DUPLICATE_MARKER`, `BAD_NESTING`, `BR_COUNT_MISMATCH`, `RAW_NEWLINE`, `INVENTED_TAG`, `MARKER_ORDER`, `EMPTY_TRANSLATION`.
- `applyTranslation` does **not** trim (except vertical text, above); whitespace policy belongs to the caller. A translation equal to the payload reproduces the cue exactly (property test), and editing only the text never changes tags, breaks, timecodes or trivia.

## Coverage (`core/coverage.ts`)

`classify(item)` is the only place that decides "does this go to the LLM?". The segmenter and `analyzeCoverage` both call it, so the report cannot diverge from the pipeline (property test).

| Status       | Reason                           | Cause                                                                                                              |
| ------------ | -------------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| skipped      | `SKIPPED_NO_LETTERS`             | cue without any Unicode letter (`♪♪`, `...`, numbers, only tags)                                                   |
| skipped      | `SKIPPED_EMPTY_BLOCK`            | lone index number                                                                                                  |
| skipped      | `SKIPPED_DRAWING`                | ASS/SSA vector drawing (`\p1`)                                                                                     |
| skipped      | `SKIPPED_FRAGMENT`               | typeset karaoke: ≤4-char token, no spaces, `\pos`/`\move` + `\t`/`\move`/`\org` (1-char: `\pos`/`\move` is enough) |
| untranslated | `UNTRANSLATED_ORPHAN_TEXT`       | text after a blank line without timing                                                                             |
| untranslated | `UNTRANSLATED_BAD_TIMING`        | unreadable `-->` line                                                                                              |
| untranslated | `UNTRANSLATED_MARKER_COLLISION`  | text resembles a marker                                                                                            |
| untranslated | `UNTRANSLATED_KARAOKE`           | ASS/SSA karaoke tags                                                                                               |
| untranslated | `UNTRANSLATED_BAD_EVENT`         | unreadable ASS/SSA `Dialogue:`                                                                                     |
| untranslated | `UNTRANSLATED_VALIDATION_FAILED` | LLM layer: the line exhausted its validation attempts                                                              |
| untranslated | `UNTRANSLATED_CONTENT_FILTERED`  | LLM layer: blocked by the provider's moderation                                                                    |

Entries carry `ref`, `location` (lines and, for cues, `startMs`/`endMs`), a ≤120-char `excerpt` with line breaks/control characters made visible, `outcome` (`kept-original` or `omitted`, following the `unparsed` export option), `params`, `cause` and `actions`. Untranslated entries come first and `maxEntries` (default 500) caps the payload while the totals stay complete. After a translation, pass `{ failures: result.failed }` so lines the LLM could not translate are reported with their LLM reason.

## Inspection (`files:inspect`)

`inspectSubtitle(path)` (`main/files/subtitle-inspector.ts`) exposes what the parser knows about a subtitle file without creating a job or calling the LLM: `validateInputFile` (absolute path, subtitle extension, ≤ 50 MB) → `readSubtitle` → `SubtitleInspection`.

- `encoding`: `meta.encoding`, `bom`, `eol` (`lf|crlf|cr|mixed`) and a confidence level derived from `meta.confidence`: `certain` (BOM or strict UTF-8, `score: null`), `high` (≥ 0.8), `medium` (≥ 0.5), `low` (below; includes the `windows-1252` fallback). The UI should warn on `medium`/`low`.
- `diagnostics`: the parser's `Diagnostic`s as-is (`code`, `severity`, `fix`, 1-based `line`/`column`, `ref`, `params`), in file order, capped at 500 with `truncated`; `totals` per severity are always complete. Codes only: the Main never sends localized text.
- `coverage`: `analyzeCoverage(doc)` with no LLM failures (nothing was sent), so it shows what the preflight would skip.

Errors use the same envelope as other channels: `INVALID_INPUT` (payload), `INVALID_PATH` (reason in the message), `INVALID_SUBTITLE` (empty or no valid cues). A separate channel (instead of extending `jobs:preflight`) lets the UI inspect a file before any job exists.

## Tests

`npm test` (vitest + fast-check, also run in CI on Linux and Windows). Highlights: round-trip properties over generated and arbitrary binary input; scanner coverage (no content lost between items); repair idempotence and `ms` preservation; cleanup idempotence and timecode preservation; segmentation identity and "text edits never touch tags"; coverage vs segmenter agreement; decoder BOM/UTF-16/windows-1252; a 10k-cue performance guard (parse ≈ 65 ms locally).

## Non-goals and open points

- No line-length/reflow checks on translated text (belongs to the LLM QC layer).
- The context hash lives in the Job Memory module ([`job-memory.md`](./job-memory.md)); this layer only exposes `cuePlainText()` (tags removed, breaks and ASS `\\h` as spaces) and `normalizeForHash()` (NFC, `\\h` → space, collapsed whitespace, trim, case preserved).
- No style filter in the parser API (`Cue.style` is exposed; filtering belongs to a later jobs/presets iteration).
- ASS `[Fonts]`/`[Graphics]`, `\\t` animations and `\\clip` are kept raw as trivia/tags; nothing is interpreted beyond what is listed above.
- WebVTT `STYLE`/`REGION` contents and cue settings are kept raw; they are not validated or interpreted.
- Cleanup covers SRT and WebVTT only and runs only before a translation. Not done: common, uppercase or OCR fixes, cleaning without translating, ASS/SSA (their positioning would be lost), a before/after list of removed text, or `seconv` as the engine (it would need an extra download and rewrites the file outside this parser).
- Image-based subtitles (PGS, VobSub, DVB) are out of scope: OCR was evaluated and dropped for its size and complexity. Their tracks stay visible as `image-based` and cannot be selected.
