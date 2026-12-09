# Preflight (cost estimate)

Before any LLM call, every `translate` / `pipeline` job estimates tokens and cost, shows what will not be translated (coverage) and, by default, waits for the user to confirm. Code: `src/main/preflight/` and the `preflight` job step.

```
probe → extract → preflight ──► decision
                                 ├─ auto-confirmed ─────────► translate → …
                                 └─ needs-confirmation ─► awaiting-confirmation (slot released)
                                         jobs:confirm / batches:confirm ─► queued ─► translate → …
                                         jobs:cancel ─► cancelled
```

## How the estimate is computed (`estimate.ts`)

It simulates the real requests with the **same production code**: Job Memory lookup in `peek` mode (does not touch `last_used_at`, so a cancelled preflight never keeps stale entries alive), `planLanes` over the misses (representatives only: `lines.copies` counts the lines filled from another one with the same context hash, which cost no request or token) with the same `llm.concurrency.perJob` (each lane simulated with only the cache and its own translations, as in the parallel run), `buildContext`, the real System Prompt (glossary included) and translate messages, and the strict JSON Schema when the model uses structured outputs. Translations not known yet are filled in the context with the source text (similar length). The System Prompt is the same in every request, so it is tokenized once (`countTokens(system) + PER_MESSAGE`) and added per chunk, and the timeline is sorted once (`SortedTimeline`). Deterministic.

- **Input tokens**: per chunk, `countMessageTokens([system, user])` (+4 per message, +3 reply priming) + the JSON Schema.
- **Output tokens**: target payload tokens × 1.2 + 8 per line (JSON keys/quotes).
- **Range**: `high = base × 1.15` (repairs and retries). The provider's prompt-cache discount is **not** subtracted (conservative).
- **Mandatory reasoning** (`planReasoning(model).needsSlack`): each request may spend its whole reasoning slack (`REASONING_SLACK_TOKENS`, 1,024), billed as output. `tokens.output.high` (and so `cost.high`, which drives auto-confirm) adds `chunks × 1,024 × 1.15`; `low` stays the visible text only. Not widened by the tokenizer factor: the provider counts these tokens.
- **Tokenizer** (`token-counter.ts`): `js-tiktoken` `o200k_base` (pure JS, lazily loaded). Exact only for models whose `architecture.tokenizer` is `GPT`; for every other family the result is `approximate: true` and the range widens to `low × 0.8 … base × 1.15 × 1.2`.
- **Cost**: tokens × price. A model is served by several OpenRouter providers at different prices (the catalog `pricing` is only the model's list price), and translation requests ask for the cheapest first (`provider.sort: 'price'`, see [`llm.md`](./llm.md#provider-routing)). So `low` uses the cheapest provider the requests can reach (`ModelInfo.routing.floorPricing`, from `/models/{id}/endpoints`) and `high` uses, per token kind, the higher of that and the list price (where a fallback may go). Without provider prices (request failed) both ends use the list price. `pricing: null` (dynamic price) → `cost: null`; auto-confirm never applies then. The estimate records the list price and the catalog date.

## Subtitle cleanup

For a job with `cleanup` ([`jobs.md`](./jobs.md#subtitle-cleanup-cleanup)), the preflight estimates the **cleaned** subtitle, the same document `translate` will send: removed text costs no token, and cache hits are looked up on the cleaned text. The step adds `estimate.cleanup: { removedCues, changedCues }`. Everything else (`lines`, coverage, line numbers) describes the cleaned document, with line numbers pointing to the source file. If no cue would remain, the step fails with `CLEANUP_REMOVED_ALL` and no estimate is made.

## Line count

One funnel, with the same names on every screen (`components/jobs/line-funnel-counts.ts`):

| Part                 | Field (`estimate.lines`) | en / pt-BR                                  |
| -------------------- | ------------------------ | ------------------------------------------- |
| lines in the file    | sum of the parts         | Lines in the file / Falas no arquivo        |
| removed by cleanup   | `cleanup.removedCues`    | Removed by cleanup / Removidas pela limpeza |
| nothing to translate | `skipped`                | Nothing to translate / Sem texto            |
| kept as is           | `untranslated`           | Kept as is / Mantidas                       |
| from the cache       | `cached`                 | From the cache / Do cache                   |
| repeats              | `copies`                 | Repeats / Repetidas                         |
| sent to the AI       | `toTranslate`            | Sent to the AI / Para a IA                  |

The batch total adds one part, **repeated in the batch** (`Batch.preflight.repeated`, en "repeated in the batch" / pt-BR "repetidas no lote"): lines another file of the batch already sends to the AI. They leave "sent to the AI", so the total still closes: translatable lines = from the cache + repeats + repeated in the batch + sent to the AI (see [Batches](#batches)). Each file's own funnel is unchanged.

- With `cleanup`, `lines` counts what is left after it: the lines in the source file are that sum plus `estimate.cleanup.removedCues`. `lineFunnel(lines, cleanup)` shows them right after the file count (**removed by cleanup**) and the changed lines apart, since they are already in the other parts. `resultFunnel` takes `result.cleanup`.
- `total = cached + toTranslate + copies` is the number of translatable lines and equals `CoverageReport.totals.translatable`: the estimator and `analyzeCoverage` ask the same `classify` about the same document, and blocks the parser could not read are never translatable (checked with real SRT and ASS files, with and without broken blocks). So the lines in the file are `skipped + untranslated + total = cues + unreadable blocks`.
- The `Preflighter` copies `totals.skipped` and `totals.untranslated` into the estimate, so the batch review and the result add up without the coverage report. Estimates saved before these fields show the lines in the file as "—"; the single review fills them from the stored coverage.
- Zero parts are not shown. The review lists the funnel (`LineFunnelList`) once; batch rows and the result write it in one line (`LineFunnelInline`). The coverage list shows which lines are left out, without counting them again; when `entries` was cut at 500 it says how many of the requested lines are listed.
- Nothing to send (`toTranslate: 0`) says why: everything came from the cache, or the file has no line to translate.
- The result uses what the job really did: `result.cache.hits` and `result.cache.copies` (`misses` includes the copies) replace the estimated parts, so it can differ from the review when the cache changed in between. No funnel for jobs that did not finish translating or did not record `copies`.
- Progress counts translatable lines: `done` starts at the cache hits and ends at `total`.

## Decision

| Condition                                                                | Decision             |
| ------------------------------------------------------------------------ | -------------------- |
| `confirmBeforeTranslate: false` (job option, default `true`)             | `auto-confirmed`     |
| `cost.high` below `preflight.autoConfirmBelowUsd`, or zero (default `0`) | `auto-confirmed`     |
| otherwise                                                                | `needs-confirmation` |

The rule lives in one pure function, `preflightDecision` (`src/main/preflight/decision.ts`), shared by the step and by `jobs:start-preview` (below). A short free quota, a batch file (`deferConfirmToBatch`) and a re-estimate asked in the review always stop; a line retry always asks, even without `confirmBeforeTranslate`.

A job with nothing to send (all lines in the cache) costs zero, so it goes on without the review: the result screen says why nothing went to the AI. Because the review is where "Ignore the cache" lives, the result screen (wizard and queue) offers "Translate again without the cache" whenever cached lines were reused (`result.cache.hits > 0`, job not already in `skip`): `jobs:retranslate`, a new job that replaces the old outputs in place (see [`jobs.md`](./jobs.md#retry-cancel-remove)). It pays for the whole file, so it goes through the decision above like any job.

**Before the job: the wizard button.** `jobs:start-preview` takes the request `jobs:create` would get and answers `StartPreview` (`{ needsReview, toTranslate? }`) without creating a job: `StartPreviewService` (`src/main/preflight/start-preview.ts`) resolves the spec with the same `resolveJobSpec`, reads the source through `translationInput`, runs `Preflighter.run` (Job Memory in `peek`, no LLM call, nothing written) and applies `preflightDecision`. The single-file wizard asks it on the output step. When the job will not stop, the button names what happens, with the review's own words: "Create subtitle" when nothing goes to the AI (`toTranslate: 0`), "Translate" when the cost is below the limit; "Estimate cost" otherwise. `needsReview: null` means unknown: an embedded video track (its lines only exist after `mkvextract`, inside the job; the renderer does not even ask), or a failure (logged; the job will report the real error). Output choices do not change the answer, so the renderer keeps them out of the query key. The batch wizard does not use it: its limit applies to the total, decided once every file is ready.

**Ignore saved translations.** The job's `memory` (`spec.memory`, see [`job-memory.md`](./job-memory.md)) goes into `Preflighter.run`. With `skip`, the lookup returns no hits, so the estimate has `lines.cached: 0` and the full cost (same numbers as a cold cache), and `estimate.memory: 'skip'` makes the review say "cache ignored". Estimates of older jobs have no `memory`.

**Switching it during the review** (`jobs:set-memory`, only in `awaiting-confirmation`; `jobs:set-model` does the same with the frozen preset's `model`, the selector of the review): the spec is updated, the `preflight` artifact is dropped and `artifacts.reestimate = true` is set, and the job goes back to the queue. The preflight runs again and, because of `reestimate`, always ends in `needs-confirmation`, even when the new cost is below `preflight.autoConfirmBelowUsd`: the user is looking at the review and must not see the job start on its own. The marker is consumed by the step. Same choice → no-op.

`jobs:confirm` sets it to `confirmed` and re-queues the job; the runner resumes at `translate` from the stored artifacts (no re-extraction, no new estimate). `awaiting-confirmation` is not running: it frees the queue slot and survives an app restart unchanged.

**Retry.** `jobs:retry` with another `memory` drops the `preflight` and `translate` artifacts (new estimate, asks again like any new estimate). Without a change, the `preflight` artifact is kept only when the `translate` artifact is complete (file still matching): the job failed after translating, so the stored estimate and the stored usage describe the same attempt. Otherwise (`reestimateUnfinished` in `job-manager.ts`) the preflight is dropped too: the lines translated before the failure are already in the Job Memory and the actual cost of the new attempt counts only the rest, so the old (full) estimate would not be comparable. When the old estimate had been accepted (`confirmed` / `auto-confirmed`), `artifacts.preconfirmed = true` makes the new one end in `confirmed` without stopping again, unless the free quota is short; a job cancelled during the review (`needs-confirmation`) asks again. The marker is consumed by the step.

## Batches

Jobs of a batch (`deferConfirmToBatch` in the spec, set by `BatchService` unless `confirmBeforeTranslate` is `false`) never auto-confirm on their own: each one stops at `needs-confirmation`. When a job pauses, `BatchService.settleTotal` checks whether every file of the batch is waiting. If so, it totals the estimates (below) and applies `preflight.autoConfirmBelowUsd` to the **total** (below the limit, or zero): the batch then goes on by itself; otherwise the user confirms once on the total (`batches:confirm`). It decides once per batch (a new estimate asked in the review is not auto-confirmed): calls for the same batch run one after another (two jobs pausing at once with `jobs.concurrency >= 2` cannot both confirm), and the decision is stored as `batches.options.totalDecided` (an atomic `json_set` claim, written before `confirmMany`), so it holds across app restarts. A short free quota or a missing estimate always leaves the confirmation to the user.

**The total counts each cache key once** (`batch/batch-preflight.ts`). Every preflight of a batch runs before any file translates, so each one sees the same cache; but the files of a cache group (same `target_lang`, `model`, `prompt_hash` and `media_scope`, `cacheGroupKey` in `jobs/warmup.ts`) translate one after the other ([cache warm-up](./jobs.md#batch-mode-srcmainbatch)), so a line sent by the first one is a cache hit for the others.

- The preflight step of a batch file (`deferConfirmToBatch`) that stops for confirmation stores `artifacts.preflight.repeats`: the group key and, for each line sent to the AI (`lookup.misses`, one per context hash), the first 16 hex characters of its context hash and the o200k tokens of its source text. Not stored with `memory: 'skip'` (`cacheGroupKey` is `null`) nor for a line retry. It stays in the artifact, out of `jobs:list`, and only while the job waits: confirming (`jobs:confirm`, the batch total) or cancelling the job deletes it, since nothing reads it afterwards. The batch total reads it through a light projection, `JobRepository.awaitingPreflights(batchIds)`: one query over the `awaiting-confirmation` jobs of the given batches that pulls only `json_extract(result, '$.preflight')` and `json_extract(artifacts, '$.preflight.repeats')` in SQLite (no `spec`, no coverage report, no per-job artifact read).
- `batchPreflight` walks the waiting files in order. A line whose key (group + hash) an earlier file already sends counts in `repeated` instead of `toTranslate`, and the file's cost range is scaled by `1 − (tokens of those lines / tokens of all its lines sent to the AI)`. The sum of the files' `toTranslate` is `toTranslate + repeated`.
- Short lines (≤ 3 words) carry the previous line in the hash, so they only repeat with the same context, exactly as the cache will see them.
- With `memory: 'skip'` there is no warm-up, so nothing is discounted: each file is charged in full.
- `settleTotal` applies the limit to this total. Local and deterministic; it does not guess hits that depend on another batch running at the same time. The scaled cost is an approximation (chunk overhead and context are not recomputed), within the estimate's range margin in practice.

## Results

- `job.result.preflight`: `PreflightEstimate` (model and price, `approximate`, lines total/cached/to translate/copies/chunks/skipped/untranslated, `memory`, `cleanup`, input/output token ranges, cost range, decision). Small enough for `jobs:list`.
- **Estimated vs actual** (`CostComparison`, `components/jobs/cost-comparison.tsx`, in `JobResult`): `result.preflight.cost` next to `result.usage.cost`, both persisted in `jobs.result`, so the comparison survives restarts and is the same from the wizard or the queue. A retry nulls `result` and (see above) re-estimates, so the new comparison never mixes two attempts. The verdict (`costVerdict`, `cost-verdict.ts`) uses the whole range: `within` (bounds included, 1e-6 tolerance), `below` / `above` with the % from the nearest bound (none when that bound is 0). No verdict for a free model (`free`), dynamic pricing (`unavailable`, `cost: null`), a failed/cancelled/interrupted job (`unfinished`: actual cost up to where it stopped) or `costIncomplete` with the known part still within range (`partial`: shown as "at least"; a known part already above `high` is still `above`). When the estimate counted cached lines it says so (`lines.cached`), or that the cache was ignored (`memory: 'skip'`).
- `jobs:preflight(id)`: the estimate plus the full `CoverageReport` (what will not be translated, where and why; capped at 500 entries), `prompt: PromptSummary` and `sample` (below).
- `PromptSummary` (`src/main/jobs/steps/prompt-summary.ts`): the exact system prompt the `translate` step will send (same `buildSystemPrompt` and inputs, so it is deterministic), its o200k token count, and which blocks went in: glossary entries, preset style, TMDB details, episode synopsis, user notes, plus `media.unavailable` when the user chose TMDB context that could not be fetched. Stored in `artifacts.preflight.prompt`; absent on jobs created before it existed. The job detail shows it both in the review and after the job ends.
- Batches: `Batch.preflight` totals the jobs waiting for confirmation (`awaiting`, `toTranslate` and `repeated` — see [Batches](#batches) — `cost` — `null` if any job has a dynamic price — and `approximate`); `batches:confirm` confirms them all.

## Sample line

The cost review draws one real line of the file as a subtitle over the title's artwork, so the screen has the look of the material being translated and the user can tell the right track was picked. `Preflighter.run` returns it as `sample` (`preflight/sample.ts`, an array of at most one line), the step stores it in `artifacts.preflight.sample` (a JSON artifact: the field is optional, no migration; jobs created earlier simply have none and open without it) and `jobs:preflight` serves it.

- **Which line.** Only lines that go to the AI: the cache misses (`lookup.misses`, so cached lines and repeats are left out; with a scope, only the lines being retried). Signs and drawings never: a line with `\pos`, `\move`, `\org`, `\clip`, `\fn`, `\fr` or `\p1` is left out, and so is a line without letters. Nothing left → no sample.
- **Choice.** Deterministic. Preferred: dialogue that fits two subtitle rows (at most 2 rows, 15 to 90 characters). Among the candidates, the first from the middle of the sent lines onwards, else the last before it (away from the opening and the credits when there is a choice). No preferred line → the same rule over any line with letters.
- **Content (`PreflightSampleLine`).** `cueId`, `line` (line in the file where it starts), `startMs` and `parts`: the text only, tags removed, as `text` and `break` parts. Same limit as `excerpt` (120 characters, `…` at the end) and control characters made visible (`visibleControls`). Jobs created before this rule stored up to 4 lines with `tag` parts; the screen picks the first one that is dialogue and drops the tags.
- **Screen.** `SubtitleStill` (`components/jobs/subtitle-still.tsx`): a 112 px strip with the TMDB backdrop of the job (a dark strip without one), the text centred in white with a black outline like a burned-in subtitle, the timecode in `data` in the corner. Plain text, never HTML. Smaller than the cost, no action. Hidden at zero cost, while recalculating, and when no recorded line is dialogue. The batch review does not show it. No request is made to the AI to get it.

## Cost per episode (model list)

The Models page shows `≈ $ per 40-min episode` for each model (`preflight/episode-cost.ts`, constants in `shared/reference-episode.ts`). It runs `estimatePreflight` over a synthetic reference episode (40 min, 800 lines, with a small glossary and speaker labels) using the real system prompt, and prices the midpoint of the token range with the catalog price of the moment. Token counts are computed once per combination of `structuredOutputs` and exact tokenizer; the price is applied per model. This is not the cost of a real file, and the ranking's dollar values are not used. The curated recommended ids live in `llm/recommended-models.ts`, with the reason for each choice.

## Retrying some lines

`jobs:retry-lines` re-runs the preflight with a scope (see [`jobs.md`](./jobs.md#retry-only-the-lines-left-in-the-original-jobsretry-lines)): `Preflighter.run({ scope })` cuts the lookup with `scopeLookup`, so `lines` counts only the lines being retried (`skipped`/`untranslated` 0) and the other lines enter the simulated `<context>` with their translation from the file. The estimate carries `lineRetry: true` and always stops for confirmation.
