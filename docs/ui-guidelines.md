# UI and writing guidelines

Rules for every screen, component, style and user-facing string in the app (`src/renderer/`, native notifications) and the website (`site/`). Wording is the priority.

**Status:** these are the target rules. Parts of the app and the site predate them (long and repeated texts, several radii, nested boxes) and are being migrated. Code you add or change follows the rules even when the code around it does not yet. Migrating screens you were not asked to touch is separate work.

## Colour

- **The palette stays as it is:** pink and violet, the pink → violet brand gradient and purple-tinted dark surfaces. It is a deliberate choice; new screens use it.
- Values live in `src/shared/brand/tokens.css` ([brand tokens](./brand-tokens.md)). Components use tokens, never literal colours.
- Success, warning and destructive colours carry status only.
- **Two icon exceptions:** the cache icon in Settings > Cache is violet, and the saved-key check (OpenRouter, TMDB and OpenSubtitles keys) is green. Both sit next to text that says the same thing.
- New colour pairs meet WCAG AA. Existing brand pairs stay.

## Writing

- **Say each thing once.** Label, help, placeholder and warning never restate one another.
- **Keep what helps, cut what drags.** Explanations stay when they change what the person does or expects. Repetition and filler go. A string over 20 words gets a second look.
- Short sentences, one idea each, active voice, sentence case. Prefer two sentences to a chain of colons and semicolons.
- **Natural in each language.** English and Brazilian Portuguese carry the same meaning, each written the way a native speaker would say it, not translated word by word. "2 in parallel" / "2 em paralelo", not "2 stretches in parallel".
- **The user's words.** Name what the person controls, not how it is built: internal terms such as preflight, chunk, lane or sidecar stay out of the interface.
- **One term per concept**, the same on every screen, in notifications, guides and the site. An action keeps its name from button to confirmation message.
- No filler, sales language or emoji.
- Errors say what happened and what to do next, without apologising. Empty states say what to do.
- Claims about cost, privacy or what leaves the computer match the [user guide](./user-guide.md#privacy-what-leaves-your-computer) exactly. Change the guide first.

### Glossary

One term per concept in the app, guides, notifications, site and READMEs. Technical docs, code and key names are not bound by it.

| Concept                        | English                               | Portuguese (Brazil)                     | Do not use                                                    |
| ------------------------------ | ------------------------------------- | --------------------------------------- | ------------------------------------------------------------- |
| One unit of work               | job                                   | tarefa                                  | "job" in Portuguese                                           |
| Credential                     | key, API key                          | chave, chave de API                     | "key" in Portuguese                                           |
| Reusable translation style     | preset                                | preset                                  |                                                               |
| Adding subtitles to a video    | mux (explain: embed)                  | mux, "fazer mux" (explain: embutir)     | re-mux, remuxar                                               |
| One subtitle entry             | line                                  | fala                                    | cue; "linha" means a file or log row                          |
| Piece of a file sent to the AI | part                                  | parte                                   | chunk, stretch, trecho                                        |
| Call to OpenRouter             | request                               | requisição                              |                                                               |
| No charge                      | free                                  | grátis                                  | gratuito                                                      |
| Saved translations             | translation cache, cache              | cache de tradução, cache                | saved translations, Job Memory                                |
| Step before paying             | cost review, estimated cost           | revisão de custo, custo estimado        | preflight                                                     |
| mkvtoolnix and ffmpeg          | video tools                           | ferramentas de vídeo                    | sidecars, components, external tools                          |
| Recognized movie or series     | title                                 | obra                                    | work                                                          |
| Episodic show                  | series                                | série                                   | show                                                          |
| Preferred model                | favorite, add to favorites            | favorito, adicionar aos favoritos       | star, estrela                                                 |
| Translation chosen for a term  | translation                           | tradução                                | rendering, forma                                              |
| Credentials tab                | Settings → Keys                       | Configurações → Chaves                  |                                                               |
| First run                      | setup                                 | configuração inicial                    | onboarding                                                    |
| Published app package          | version                               | versão                                  | build, "release" in Portuguese                                |
| Subtitle file text format      | encoding, file warnings               | codificação, avisos do arquivo          | parser; "encoding" in Portuguese                              |
| Rough token count              | approximate token count               | contagem de tokens aproximada           | tokenizer                                                     |
| Ended successfully             | done                                  | concluído, concluída                    | finished, completed                                           |
| Translation temperature        | fidelity (Faithful · Balanced · Free) | fidelidade (Fiel · Equilibrado · Livre) | temperature, creativity (the number is only under "Advanced") |

"Batch / lote", "queue / fila", "track / faixa", "glossary / glossário" and "Retry / Tentar de novo" stay as they are. "Finished" is used only where it also covers cancelled jobs ("Remove finished"). Standard English phrases such as "release page" are avoided: say "download page" and "what’s new".

### Help text

- A field with a help icon (`HelpTip`, the `help` prop of `Field` and `SettingRow`) shows no fixed text saying the same.
- Counters, errors, warnings and consequences (cost, data loss) stay visible.
- A placeholder earns its place by showing something the label does not, and is not repeated on every row of a list.

## Numbers

- Line counts follow one funnel, with the same names everywhere: lines in the file, nothing to translate, kept as is, from the cache, repeats, sent to the AI. The parts add up to the total.
- Decimals, thousands and money follow the **app language**, including editable fields, not the operating system locale.
- An unknown value is shown as "—", never as zero.

## Shape and surfaces

- One corner radius, 6px, from the tokens. Only dots, spinners and similar are circular.
- Spacing and dividers separate sections. No bordered box inside a bordered box, except fields, buttons, selectable rows and code or subtitle blocks.

## Hierarchy

- Each screen has one thing that matters most, plus its primary action. Everything else is smaller and muted. On the cost review that is the cost and **Translate**.
- The primary button follows what the person most likely does next in that view. In Presets it is **Save** while a preset of the person is being edited, and **Duplicate to edit** on a built-in one; **New preset** is secondary.
- Exception: **Translate** in the sidebar stays on its own and larger, as the core of the app and the way back to the main flow. Its border and gradient show only while it is active; otherwise it is a plain outlined item.
- Lists people compare, such as the queue, are dense tables.
- Running text is left aligned. Centring is a deliberate exception.

## Type

- The monospace font with `tabular-nums` is for subtitle data: file names, paths, timecodes, line numbers, raw subtitle text, line counts, tokens and costs.
- One pattern: the `data` class (`src/renderer/src/styles/main.css`: `--font-mono` with `tabular-nums`, JetBrains Mono already bundled). Never combine `font-mono` and `tabular-nums` by hand. Put it only on the data span, not on the whole sentence around it (use `<Trans>` to wrap a path inside a translated string).
- Long file names use `MiddleTruncate` (keeps the episode and extension, full name in the tooltip) with `data`.
- Prose, labels, headings and buttons use the sans font.
- Sentence case. No letter-spaced uppercase labels above headings.

## Character comes from the domain

- Show real subtitle material (lines, tags, timecodes) where a generic metric card or illustration would go.
- Backgrounds are plain. The exceptions are the TMDB artwork of the current work behind the wizard and the queue detail, under semi-opaque panels; the dimmed artwork of a title from the queue behind the other screens (Settings → General → Artwork in the background, on by default, drawn once per launch, never rotating); and colour glows used sparingly.
- The artwork fills the whole window. The sidebar and the status bar float on it: inset 8px from the window edges, card surface at 90% with blur, border and shadow. The status bar is two groups (activity on the left, alerts and version on the right), each shown only when it has something.
- Illustrations, if any, appear only in empty states.
- Decorative icons and glows are used sparingly: each one supports the hierarchy and never competes with the content or lowers text contrast.
- An icon is never the only way to convey information, state or an action: pair it with text. An icon-only button is reserved for universal actions and has an accessible name and a tooltip.
- A suggestion is labelled "suggested" in muted text; an icon may accompany it.
- Motion answers a user action or shows progress. No decorative loops.
- The site does not draw fake operating-system window frames; app images are legible at the size they are shown.

## Motion

Motion answers a user action or shows progress. Plain CSS in the app (`src/renderer/src/styles/main.css`), no animation library.

- **Tokens:** easing `ease-out-soft` (`cubic-bezier(0.2,0,0,1)`, entries) and `ease-in-soft` (`cubic-bezier(0.4,0,1,1)`, exits); animations `overlay-in/out` (dialog backdrop), `pop-in/out` (dialog box), `slide-in/out` (popover, select, tooltip: 4px from the side they open on, `floatingMotion` in `components/ui/popover.tsx`), `fade-in`, `row-in`, `row-done`, `progress-band`; `collapse-panel` and `enter-fade` utilities.
- **Durations:** 120 ms micro, 180 ms default, 260 ms screen change, 700 ms artwork crossfade. The exit is always shorter than the entry. Nothing else goes over 300 ms.
- **What moves:** overlays open and close; disclosures (`Collapse`) ease their height to and from `auto`; the TMDB artwork crossfades when the title changes; wizard steps slide 10px in the direction of travel while the step marker glides (View Transition, `withViewTransition` in `lib/motion.ts`); a page change crossfades `<main>` only (the sidebar and status bar stay put); a job eases between cost review, progress and result (`PhaseFrame`); in the queue a new row fades in, the status pill fades to its new state and a job that ends well gets one highlight that fades out; progress bars move their width in 300 ms ease-out; loading TMDB data shows skeletons in the shape of the result.
- **Do not:** animate counters (lines, cost, tokens), subtitle tables, layout on every progress event (only `transform` and `opacity`; `width` only on progress bars), parallax on the artwork, pulsing glows or confetti.
- **Reduced motion:** the system setting stops every animation, transition and View Transition; state is still shown by text and focus stays visible. Screenshots (`scripts/screenshots`) turn motion off entirely.

## Before finishing a UI or text change

1. Every rule above that applies to the change is met.
2. Every changed string exists in `en` and `pt-BR` and reads naturally in both.
3. Screenshots before and after (desktop; also narrow width for the site) go with the change.
4. Keyboard focus is visible.

Related: [renderer](./renderer.md), [website](./site.md), [brand tokens](./brand-tokens.md).
