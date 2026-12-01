# Subtitle cleanup before translation (SRT and WebVTT)

Status: approved on 2026-11-30.

## Intent

Bring part of Bazarr's "Sub-Zero" content modifications to BakaSub: remove hearing-impaired content, style tags and emoji from a subtitle **before** it is translated. Removed text is not sent to the AI, so it is not paid for and does not appear in the output.

## Goals

- Three opt-in cleanups for `translate` and `pipeline` jobs: hearing-impaired removal (with "keep song lyrics"), remove style tags, remove emoji.
- The cost estimate, the Job Memory lookup and the output all see the same cleaned subtitle.
- The user can see how many lines were removed and how many were changed.

## Non-goals (later stages)

- Common fixes, uppercase fix and OCR fixes.
- Cleaning a file without translating it.
- ASS and SSA files.
- A before/after list of removed text.
- `seconv` as the cleanup engine.

## Anti-goals

- Changing the source file.
- Changing anything when every option is off (old and queued jobs included).
- Removing spoken dialogue under any rule other than the ones written below.
- Losing timecodes, kept tags, WebVTT headers or `NOTE`/`STYLE`/`REGION` blocks.

## Constraints

- Rules work on the AST (`src/main/parsers/`), never on the raw file text. Only text nodes reach the model.
- The module is pure (no `electron` import), so it also serves the server build.
- UI and copy follow `docs/ui-guidelines.md`, in `en` and `pt-BR`.

## Approaches

| Approach                                         | Gains                                                                     | Costs                                                                                                                                                                                 |
| ------------------------------------------------ | ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **A. Own rules on the AST (chosen by the user)** | Keeps tags and timecodes, counts every change, nothing to download        | Each rule has to be written and tested                                                                                                                                                |
| B. `seconv` before translating                   | Ready-made hearing-impaired removal, common fixes, casing and tag removal | Needs a tool the app does not ship (the OCR work that would have added it was cancelled), optional 41 to 43 MB download, rewrites the file outside our parser; no emoji removal found |
| C. Ask the model                                 | Almost no code                                                            | Pays for removed text, not deterministic, empty answers are rejected today                                                                                                            |

Also decided by the user: translation jobs only, and SRT and WebVTT only.

Everything below is a proposal of this document unless stated above.

## Design

### Where it runs

A pure function, `cleanDocument(doc, options)`, returns the new document and a report `{ removedCues, changedCues }`. `translationInput` calls it for `srt` and `vtt`, so `preflight` and `translate` receive the same document. ASS and SSA are returned untouched.

### Job spec

`cleanup?: { hearingImpaired, keepLyrics, removeTags, removeEmoji }` on `translate` and `pipeline` specs and on batch options. It is frozen at creation, so retries reuse it. Absent means no cleanup. `keepLyrics` only applies with `hearingImpaired`.

### Hearing-impaired removal

| Case                                                                             | Result                                                                                                                                                                                         |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Text in `[]`, `()`, `{}` (without a backslash), `（）`, `［］`, `【】`           | Removed with the delimiters, also across line breaks and tags of the same cue                                                                                                                  |
| Opening delimiter with no closing one                                            | Left as it is                                                                                                                                                                                  |
| `[…]:` or `(…):` at the start of a line (`[Man]: Hi`)                            | The colon goes with the brackets (decided on 2026-12-01)                                                                                                                                       |
| Uppercase label followed by a colon at the start of a line (`JOHN:`, `- MAN 2:`) | Label removed, speech kept. With a single label and no known speaker, the label becomes the cue's speaker, so the model still knows who talks. Not in a two-person cue (decided on 2026-12-01) |
| `Note:` and other labels with lowercase letters, or with fewer than two letters  | Kept                                                                                                                                                                                           |
| File where most cues are entirely uppercase                                      | The label rule is skipped, so `I TOLD HIM: NO` is not cut                                                                                                                                      |
| Uppercase description without delimiters (`DOOR SLAMS`)                          | Kept                                                                                                                                                                                           |
| Two-speaker cue where one line is removed                                        | The remaining line loses its dialogue dash                                                                                                                                                     |

Parentheses can hold real speech. The option's help text says that text in brackets and parentheses is removed.

**False positives** (decided on 2026-12-01): cover the common cases and prefer leaving text over removing speech.

- A label is kept when the rest of its line (or the next line, for a label alone) is entirely uppercase (`I TOLD HIM: NO`, and also `MAN: STOP!`).
- `PS`, `P.S.`, `OBS`, `NOTE`, `NOTA`, `WARNING`, `AVISO` and `ATENÇÃO` are never labels.
- The parentheses of `:(`, `:)`, `;)` and `:-(`, standing on their own, are not delimiters.

**Lyrics** are text marked with `♪` or `♫`. With "keep song lyrics" on (default), the label rule does not touch those lines and the notes stay. With it off, the text between two notes is removed, and a line with a single note is removed. Delimited content is removed even when it holds notes (`[♪ upbeat music ♪]`). `#` as a music marker is not recognised.

### Remove style tags

| Format | Removed                                                                       | Kept                                                           |
| ------ | ----------------------------------------------------------------------------- | -------------------------------------------------------------- |
| SRT    | `i b u s font c v lang`, style overrides inside `{…}`                         | `\an`, `\a` and `\pos` (position)                              |
| WebVTT | `c i b u v lang`, inner timestamps, `ruby` tags and the whole content of `rt` | Cue settings, `STYLE` blocks, the speaker read from `<v Name>` |

### Remove emoji

Removes grapheme clusters that render as emoji: those with `Emoji_Presentation` (including flags and joined sequences), keycaps, and pictographs followed by `U+FE0F`. `♪ ♫ ♥ © ® ™` stay unless written with `U+FE0F`. Note that `Extended_Pictographic` alone matches `© ® ™ ♥`, so it must not be used by itself.

### After the rules

- In changed lines only: collapse the double spaces left behind, drop empty lines and empty tag pairs.
- A cue is removed when hearing-impaired or emoji removal took content from it and what is left has no letter or digit, except one that keeps a music note while "keep song lyrics" is on. Tag removal alone removes a cue only when no visible text is left (`<i>...</i>` stays as `...`).
- Cues that no rule changed are not touched, including ones that already had no letters.
- Removed cues leave the output. SRT is renumbered by the existing repair. Cue ids are not renumbered, and line numbers in reports still point to the source file.
- If every cue would be removed, the job fails with its own error code before writing or sending anything.
- In a `pipeline` that also embeds the original external subtitle, that copy stays unchanged.

### Counts and cache

`PreflightEstimate` and the job result gain `cleanup: { removedCues, changedCues }`. The line funnel starts with the lines in the file, then those removed by cleanup, then the existing parts, and it must add up.

The Job Memory key does not change and no migration is needed. Hashes are computed on the cleaned text: a changed line, or a short line whose previous line changed, is looked up as new text.

### Interface

- A "Subtitle cleanup" group in the output step of the single and batch translation wizards. All options off at first; the last choice is remembered in Settings.
- For an ASS or SSA input the group is disabled and says why. In a mixed batch it says that ASS and SSA files are not changed.
- Cost confirmation and job result show the counts when they are above zero.

## Testing

- Table tests per rule, for SRT and WebVTT.
- All options off: the document is identical.
- Property: the cleaned output parses again, keeps every timecode of the kept cues, and cleaning twice equals cleaning once.
- WebVTT: removing the first cue keeps the header and the trivia blocks; edited text is escaped.
- Preflight and translation receive the same cues; gaps in cue ids do not break either.

## Documentation

`docs/parsing.md`, `docs/jobs.md`, `docs/preflight.md`, `docs/user-guide.md`, both READMEs.

## Left to the builder

Module layout, how removed items hand their `leading` trivia to the next one, settings key names, component structure.
