# UI and writing guidelines

Rules for every screen, component, style and user-facing string in the app (`src/renderer/`, native notifications) and the website (`site/`). The goal is an interface that gets its character from subtitles, not from decoration.

**Status:** these are the target rules. Parts of the app and the site predate them (gradient, violet, several radii, long helper texts) and are being migrated. Code you add or change follows the rules even when the code around it does not yet. Migrating screens you were not asked to touch is separate work.

## Colour

- **Pink is the only brand colour** (cherry blossom), always solid. Shades of pink are fine in artwork such as the icon.
- No gradients, glows or halos, on surfaces, text, borders or progress bars.
- Greys are neutral, without a purple tint.
- Filled pink marks the primary action, at most one per screen. Active navigation, selected rows and wizard steps use a neutral state, with at most one small pink marker.
- Success, warning and destructive colours carry status only.
- Text meets WCAG AA. Text on pink uses `--primary-foreground` (dark); white on this pink fails.
- Values live in `src/shared/brand/tokens.css` ([brand tokens](./brand-tokens.md)). Components use tokens, never literal colours. Do not add uses of `--violet`, `--brand-gradient` or `bg-brand`.

## Shape and surfaces

- One corner radius, 6px, from the tokens. Only dots, spinners and similar are circular.
- Spacing and dividers separate sections. A border means "clickable" or "these things belong together".
- No bordered box inside a bordered box, except fields, buttons, selectable rows and code or subtitle blocks.
- Chips show state or an alert. Information is written as text: "Context: glossary (6), preset style, TMDB details".

## Hierarchy

- Each screen has one thing that matters most, plus its primary action. Everything else is smaller and muted. On the cost review that is the cost and **Translate**.
- Lists people compare, such as the queue, are dense tables.
- Running text is left aligned. Centring is a deliberate exception.

## Type

- The monospace font with `tabular-nums` is for subtitle data: file names, paths, timecodes, line numbers, raw subtitle text, line counts, tokens and costs.
- Prose, labels, headings and buttons use the sans font.
- Sentence case. No letter-spaced uppercase labels above headings.

## Character comes from the domain

- Show real subtitle material (lines, tags, timecodes) where a generic metric card or illustration would go.
- Backgrounds are plain. The exception is the TMDB artwork of the current work behind the wizard and the queue detail, under semi-opaque panels.
- Illustrations, if any, appear only in empty states.
- No sparkle or "magic AI" icons. A suggestion is labelled "suggested" in muted text.
- Motion answers a user action or shows progress. No decorative loops.
- The site does not draw fake operating-system window frames; app images are legible at the size they are shown.

## Writing

- **Natural in each language.** English and Brazilian Portuguese carry the same meaning, each written the way a native speaker would say it, not translated word by word. "2 in parallel" / "2 em paralelo", not "2 stretches in parallel".
- **The user's words.** Name what the person controls, not how it is built: internal terms such as preflight, chunk, lane or sidecar stay out of the interface.
- **One term per concept**, the same on every screen, in notifications, guides and the site. An action keeps its name from button to confirmation message.
- Short sentences, one idea each, active voice, sentence case. Prefer two sentences to a chain of colons and semicolons.
- No filler, sales language or emoji.
- Errors say what happened and what to do next, without apologising. Empty states say what to do.
- Claims about cost, privacy or what leaves the computer match the [user guide](./user-guide.md#privacy-what-leaves-your-computer) exactly. Change the guide first.

### Help text

- Static explanations of a field live in its help icon (`HelpTip`, the `help` prop of `Field` and `SettingRow`), never repeated as fixed text below it.
- Visible text is for state: counters, errors, warnings and consequences (cost, data loss).
- A placeholder earns its place by showing something the label does not, and is not repeated on every row of a list.

## Numbers

- Line counts follow one funnel, with the same names everywhere: lines in the file, nothing to translate, kept as is, from the cache, repeats, sent to the AI. The parts add up to the total.
- Decimals, thousands and money follow the **app language**, including editable fields, not the operating system locale.
- An unknown value is shown as "—", never as zero.

## Before finishing a UI or text change

1. Every rule above that applies to the change is met.
2. Every changed string exists in `en` and `pt-BR` and reads naturally in both.
3. Screenshots before and after (desktop; also narrow width for the site) go with the change.
4. Keyboard focus is visible and contrast still meets AA.

Related: [renderer](./renderer.md), [website](./site.md), [brand tokens](./brand-tokens.md).
