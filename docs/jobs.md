# Jobs

`src/main/jobs/` runs every user action on files as a persisted **job**: extract tracks, translate a subtitle, mux subtitles into an MKV, or the whole pipeline. Pure Node apart from the IPC handlers; composed in `create-job-module.ts`.

```
jobs:create ──► resolveJobSpec (Zod + path guard + resolved preset snapshot) ──► jobs row (queued)
JobManager (FIFO, concurrency = settings 'jobs.concurrency', default 2)
  └─ JobRunner.run(spec, artifacts, workDir)       userData/cache/jobs/<id>/
        resume at the first step whose artifact does not verify
        probe → extract → preflight → translate → write → mux   (subset per kind)
  └─ status, step, progress, artifacts, result, error persisted at every transition
jobs:progress (throttled 250 ms; state transitions immediately)
```

Every write a running job makes goes through one per-job queue, so they land in call order: the per-chunk progress snapshot (coalesced to the latest while one is waiting) can never complete after `onStep`, `pause`, `hold` or `finish`. Writes that do not change the status (`progress`, `step`, `artifacts`) are also guarded in SQL by `status = 'running'` (`JobRepository.updateWhileRunning`), so a late write cannot touch a job that already left `running`.

During the translate step `progress.translation` carries `done/total/cached`, `chunk { completed, count, inFlight }` and the `timeline` map of the episode (cached, translated, failed and in-flight ranges, plus the lane cuts; see [`llm.md`](./llm.md#lanes-parallel-translation)). The renderer draws neither `chunk` nor `timeline`: the progress is one continuous bar (`done / total`, accessible label "Translation progress" with the line count as `aria-valuetext`) plus "done of total lines · time left". The time left (`components/jobs/eta.ts`) projects the pace of `done - cached` since `startedAt` over the lines still missing, and shows nothing until 5 lines and 5 s of work. While every lane waits on OpenRouter (rate limit, lane cooldown after a 429, backoff), `progress.waiting { reason, untilMs }` is set; it is cleared when the request goes out and never kept in a terminal state. See [`rate-limits.md`](./rate-limits.md).

## Kinds

| `kind`      | Input                                             | Steps                                                     | Output                                                                                                                                                                                                            |
| ----------- | ------------------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `extract`   | video + track ids                                 | probe → extract → write                                   | `<base>.<lang\|und>.<ext>` (`naming: 'player'`, default with one track; same language twice → `<base>.<lang>.<n>.<ext>`) or `<base>.<trackId>.<lang\|und>.<ext>` (`naming: 'track'`, default with several tracks) |
| `translate` | `.srt` / `.ass` / `.ssa` / `.vtt`                 | translate → write                                         | `<base>.<targetLang>.<ext>`                                                                                                                                                                                       |
| `mux`       | video + 1..32 subtitles (language, name, default) | probe → validate → mux                                    | `<base>.<lang>.mkv`                                                                                                                                                                                               |
| `pipeline`  | video + track id, or video + external subtitle    | probe → extract → preflight → translate → [write] → [mux] | by `outputMode` (see below): `<base>.<targetLang>.mkv`, `<base>.<targetLang>.<ext>`, or both                                                                                                                      |

A `pipeline` whose source is an **external subtitle** (a file from disk or an OpenSubtitles download, for a video with no usable track) has no `extract` step and can also embed that subtitle (`options.includeSourceSubtitle`). See [`subtitle-sources.md`](./subtitle-sources.md).

### Pipeline output mode (`options.outputMode`)

| `outputMode`    | Steps after `translate` | Result                                                                                                |
| --------------- | ----------------------- | ----------------------------------------------------------------------------------------------------- |
| `mux` (default) | `mux`                   | the source MKV itself, replaced (an MP4 source: `<base>.mkv` next to it)                              |
| `subtitle`      | `write`                 | `<base>.<targetLang>.<ext>` next to the video; the MKV is never read again, no remux free-space check |
| `both`          | `write` → `mux`         | both files                                                                                            |

- The subtitle name is `<video base>.<BCP-47 language>.<ext>` (`Episode.mkv` → `Episode.pt-BR.ass`), the convention players use to auto-load external subtitles. `JobResult.subtitle` carries its path (also the first entry of `outputs`).
- **Compatibility**: `options.alsoWriteSubtitle` is deprecated: when `outputMode` is absent, `true` → `both`, `false`/absent → `mux`; an explicit `outputMode` wins. Specs store `outputMode`; a spec that holds only `alsoWriteSubtitle` is read through `pipelineOutputMode` in `planFor`, so queued/failed jobs resume with the same steps. The renderer's default stays `mux` (the last choice is remembered in Settings by the UI).
- `jobs:retry`/cancel need no special case: `write` is never reused from a previous attempt, and `subtitle` mode has no step that touches the MKV. Cancel removes the `.partial` and leaves the source and any finished output alone.
- **Where outputs go**: always next to the source (`spec.outputDir` = the source folder). Requests carry no `outputDir` or `options.overwrite`: Zod strips them, and the `overwrite` of a persisted spec is ignored.
- **Name collisions** (`extract`, `translate`, `pipeline` subtitle): a file with the same name is replaced (atomic rename). The only exception is the job's own source file, which gets ` (2)` instead (`resolveOutputPath`).
- **The video is replaced in place** (`mux` step): `mkvmerge` writes `.<name>.bakasub-partial.mkv` next to the source, which is renamed over it only on success. An MP4 cannot be replaced by an MKV of the same name: it gets `<base>.mkv` next to it and the MP4 stays. A job whose previous output is a separate `<base>.<lang>.mkv` has that file replaced by its line retry (`patch.previous.mkv`) and retranslation (`replace.mkv`).
- **Replacing a file** (`media/replace-file.ts`, used by `write` and `mux`): `rename` over the target, retried while it is locked (`EBUSY` everywhere; `EPERM`/`EACCES` on Windows, where a player, the antivirus or the indexer may hold it), about 7 s in all on Windows. Still locked → `FILE_IN_USE`; a permission error outside Windows → `OUTPUT_NOT_WRITABLE`. The `.partial` is deleted and the target is untouched in both cases.
- **Same file, several jobs**: the mux and the subtitle write (`.partial` copy) run under an in-process lock per resolved target path, abortable with the job's signal (`jobs/path-lock.ts`), so two jobs on one MKV (two languages, a translation and a mux) take turns and the second starts from the file the first wrote.
- **No duplicate track**: when the target is the source, the mux step probes it again (the probe artifact may be stale after a retry) and drops the subtitle tracks named `<Language> (BakaSub)` in the target language (`--subtitle-tracks !ids`), so a retry or a new translation replaces the earlier one. The `probe` step refuses a pipeline whose `trackId` is that BakaSub track (`INVALID_INPUT`): with `keepOriginalSubtitles: false` the original track is gone from the file and the ids have moved. A `mux` job (subtitle files chosen by hand) drops nothing: muxing the same file twice keeps both tracks, and the single Mux screen says so when the video already has a subtitle in that language.
- `extract` naming: `options.naming` (`player` | `track`); default `player` with a single track, `track` with several (batch: `options.extractNaming`, applied per item). Specs persisted without `naming` behave as `track`.

A video is `.mkv` or `.mp4` (`MEDIA_EXTENSIONS`). Every video written is `.mkv`; see [MP4 sources](#mp4-sources).

Steps (`steps/*.step.ts`) are shared by every kind (`plan.ts`):

- **probe**: `mkvmerge -J` → subtitle tracks (`media/mkv-probe.ts`). Supported: `S_TEXT/UTF8`, `S_TEXT/ASCII`, `S_TEXT/ASS`, `S_TEXT/SSA`, `S_TEXT/WEBVTT`. PGS/VobSub/DVB (`image-based`, would need OCR, out of scope) and other text codecs without a parser (`no-parser`, e.g. USF) are listed but rejected. Track language: `language_ietf`, else ISO 639-2 → BCP-47 table (`media/languages.ts`); `und` = unknown.
- **extract**: one pass for all requested tracks into the work dir: `mkvextract` on Matroska, ffmpeg on MP4.
- **preflight**: token/cost estimate and coverage; may stop the job in `awaiting-confirmation` (see [`preflight.md`](./preflight.md)).
- **translate**: decode → parse → [cleanup](#subtitle-cleanup-cleanup) when asked → `translateDocument` (see [`llm.md`](./llm.md)) → `serializeRepaired` → UTF-8 (BOM if the source had one). `sourceLang`: job option, else filename suffix (`ep01.en.srt`), else the track language.
- **validate** (mux): each subtitle must parse; nothing is repaired. Failure → `INVALID_SUBTITLE` before touching the MKV.
- **write**: publishes work-dir files next to the source (atomic copy; replaces a file of the same name, never the source).
- **mux**: `mkvmerge` keeps every original track and attachment (fonts); the new track gets `--language`, `--track-name` (`<Language> (BakaSub)` in the pipeline) and the default flag; with `setDefault` the original subtitle tracks lose theirs; `keepOriginalSubtitles: false` → `--no-subtitles`.

### Subtitle cleanup (`cleanup`)

`translate` and `pipeline` requests (`jobs:create`) and batches (`batches:create`, one choice for every job) accept `cleanup?: { hearingImpaired, keepLyrics, removeTags, removeEmoji }`, all four booleans (Zod; anything else → `INVALID_INPUT`). The rules are in [`parsing.md`](./parsing.md#cleanup-before-translation-cleanup). The translation wizards send it from the cleanup line of their preset step (see [`renderer.md`](./renderer.md)).

- **Frozen at creation** in the spec, so retries (with or without a `memory` change) and `jobs:set-memory` reuse it. A batch also keeps it in its `options` JSON. With `hearingImpaired`, `removeTags` and `removeEmoji` all off (`keepLyrics` alone does nothing) the spec has no `cleanup`. No `cleanup`, including every job persisted before it, changes nothing. `extract` and `mux` ignore it.
- **Where it runs**: `translationInput` applies `cleanDocument` in memory after parsing, so `preflight` and `translate` get the same cues. Only SRT and WebVTT change; ASS/SSA pass through and report zeros. The source file is never written, and a `pipeline` that embeds the original external subtitle muxes that file as it is.
- **Counts**: `result.preflight.cleanup` (estimate) and `result.cleanup` (what the translated file went through), both `{ removedCues, changedCues }`, present only on jobs with `cleanup`.
- **Nothing left**: when every cue would be removed, the job fails with `CLEANUP_REMOVED_ALL` at the `preflight` step, before the estimate, any LLM request or any output. A retry fails the same way, since the choice is frozen: create the job again with fewer options.
- **Cue ids** are not renumbered, so they have gaps; `line` and timecodes still point to the source file. Warnings do not mention repairs that only the cleanup causes (the SRT renumbering after a removal); problems the file already had are still listed.
- The **Job Memory** key is the same: hashes are computed on the cleaned text, so a cue whose text sent to the model did not change still hits.

## Outputs never corrupt anything

- A subtitle output never overwrites the source; a muxed MKV replaces it only once the new file is complete.
- Every final file is written as `.<name>.bakasub-partial.<ext>` in the destination directory and renamed only on success (atomic on the same filesystem); failures and cancellation delete it.
- Free space is checked before mux (`source + subtitles × 1.05`, `DISK_FULL`) and before extraction (100 MB in the work dir).

## mkvtoolnix (`media/mkvtoolnix*.ts`)

- Binaries come from `SidecarManager.resolve` (system copy or verified download, `SIDECAR_MISSING` if neither) and run through `ProcessRunner` (abort → SIGTERM → SIGKILL after 3 s; **no timeout**, big files take long).
- `--gui-mode`: `#GUI#progress NN%` → step progress, `#GUI#warning` → job warnings, `#GUI#error` → error message. `ProcessRunner` delivers each stdout line through `onStdoutLine`.
- Exit codes: `0` ok, **`1` = finished with warnings (success → `completed-with-warnings`)**, `2` error (`MEDIA_TOOL_FAILED`).
- Fields read from `mkvmerge -J`: `codec_id`, `language`, `language_ietf`, `track_name`, `default_track`, `forced_track`, `num_index_entries`.

## MP4 sources

The container decides, not the file name: `mkvmerge -J` reporting `MP4/QuickTime` sets `MediaProbe.mp4`.

- **Probe.** MP4 tracks carry no `codec_id`; `Timed Text` (tx3g / `mov_text`) with a track ID (`properties.number`) becomes `format: 'srt'` with `streamId`. `VobSub` is `image-based`, anything else `no-parser`. `mkvmerge` does not report default/forced flags, an event count or the video frame rate for MP4, and does not list TTML tracks.
- **ffmpeg** (`media/ffmpeg*.ts`) only extracts: `-copyts -f mov -i <source> -map 0:i:<streamId> -c:s srt …`, every track in one run. `-map 0:i:` selects by MP4 track ID, so no stream order is assumed. Each output is then stripped of the `<font face size>` ffmpeg writes from the track's default style (`stripDefaultFont`); colors stay. `-copyts` keeps the source timeline, which `mkvmerge` also keeps; without it ffmpeg subtracts the file's start time and the subtitle drifts. `-f mov` stops the file from being read as another format. No progress is reported; abort → SIGTERM → SIGKILL.
- **Availability.** The probe step of a job that will extract from an MP4 checks ffmpeg first and fails with `FFMPEG_MISSING` before any work. `mux` and pipelines with an external subtitle never need it. The screens block the start and offer the download earlier.
- **Losses** (`mp4-notices.ts`): `mp4-extracted` when a track was extracted (SRT keeps italics, bold and underline; position and color are lost) and `mp4-originals` when the MP4's text tracks went into the MKV (`mkvmerge` converts them to SRT without formatting). Both are derived from the persisted artifacts, so they survive a confirmation or a retry that skips the finished steps.

## States

```
queued → running(step) → [awaiting-confirmation] → completed | completed-with-warnings
                        ↘ failed | cancelled | interrupted
```

- `queued` also covers a batch file waiting for the first file of its cache group to translate (see [cache warm-up](#batch-mode-srcmainbatch)).
- `awaiting-confirmation`: the preflight is waiting for the user ([`preflight.md`](./preflight.md)); not running, the slot is free, survives restarts; `jobs:confirm` re-queues it, `jobs:cancel` discards it.
- **Warnings** (`JobResult.warnings`, `JobWarning`): the Main records a code and its data (`free-quota`, `media-not-sent`, `auto-fixed`, `output-mode`, `mp4-extracted`, `mp4-originals`, `tool`) and the renderer words them (`lib/job-warnings.ts`), dropping repeats. `tool` carries mkvtoolnix's own message, shown in the tool's language. A warning stored as a plain sentence instead of a code is shown as it is; `spec.mediaUnavailable` follows the same rule.
- `completed-with-warnings`: translation left lines untranslated (`result.failedLines`: `cueId`, `reason`, and the source `excerpt` + `location` (line, start/end ms) built with `analyzeCoverage`, so the UI lists which lines stayed in the original language) or mkvtoolnix reported warnings (`result.warnings`). The term consistency report (`result.consistency`, see [`llm.md`](./llm.md#term-consistency-pass-qualityterm-consistencyts)) is informational and never changes the status; `jobs:dismiss-consistency` only sets `result.consistencyDismissed` on a terminal job that has one.
- **Show in folder** (`jobs:reveal`): the Main reads `result.outputs` of the job itself (the renderer sends only the job id, never a path) and calls `shell.showItemInFolder` on one existing file per folder (`jobs/reveal-outputs.ts`), so MKV + subtitle in the same folder open it once. Outputs deleted or moved come back in `missing` and the UI shows a toast naming them. The button is secondary and appears on every finished job with outputs (translate, extract and mux, in the wizard and in the queue).
- `failed`: `error = { code, message }` (`AppError` code, or `INTERNAL` for bugs) and `step` = where it stopped. The work dir is kept.
- `cancelled` (user) deletes the work dir; `interrupted` (shutdown or crash) keeps it. On boot, `running` rows become `interrupted`.
- `result.usage` keeps the LLM cost even for cancelled/failed jobs.

## What the queue sees of a spec

The renderer never gets the spec; `toDto` derives small summaries from it:

- `Job.media` (`media-summary.ts`): title, artwork and episode of the frozen TMDB context.
- `Job.translation` (`translation-summary.ts`, `translate`/`pipeline` only): `model` (OpenRouter id), `preset` (`{ id, name }` as named at creation), `targetLang`, `sourceLang`, read from the `PresetSnapshot` and languages the spec froze in `resolveJobSpec`; without a frozen `sourceLang` the language of the extracted track (`artifacts.extract`, the one the translation uses) fills it. `syncRisk` is the one frozen with an external subtitle (`subtitle.syncRisk` of `jobs:create`). Every field is optional and type-checked: a spec persisted without one (or with a malformed one) just omits it and the UI says "not recorded". No migration is needed.
- `Job.memory` (`jobMemoryMode`).

## Retry, cancel, remove

- `jobs:retry` (failed / cancelled / interrupted): back to `queued`, `attempt + 1`. The runner resumes at the **first step whose artifact does not verify** (`artifacts.ts`: probe info, extracted and translated files with size + sha256); everything from there on is redone. Outputs (`write`, `mux`) are always redone. Translation is cheap anyway thanks to the Job Memory. The retry keeps the job's `memory` choice; `jobs:retry { id, memory }` can switch it, which also drops the `preflight` and `translate` artifacts (see [`job-memory.md`](./job-memory.md)). Without a switch, an unfinished translation also re-runs the preflight, without asking again if the old estimate had been accepted, so the estimated vs actual comparison covers one attempt (see [`preflight.md`](./preflight.md#decision)).
- `jobs:retry-lines { id, model? }`: retry **only the lines that stayed in the original** of a `completed-with-warnings` `translate`/`pipeline` job; see [below](#retry-only-the-lines-left-in-the-original-jobsretry-lines).
- `jobs:retranslate { id }` (`completed` / `completed-with-warnings`, `translate`/`pipeline`): "Translate again without the cache". A **new** job (the finished one stays as it is) with the frozen spec (preset snapshot, model, TMDB context, output choices), `memory: 'skip'` and `deferConfirmToBatch: false` (outside the batch, which has finished). `artifacts.replace = { subtitle?, mkv? }` holds the outputs of the old job that still exist: `write` and `mux` write over them in place, exactly like `patch.previous` of a line retry (atomic rename at the end, never the source), so a cancel or a failure leaves the old translation untouched. Outputs deleted since then are left out and the new job names its files as usual. It pays for the whole file, so it goes through the preflight decision like any job.
- `jobs:cancel`: queued → `cancelled` directly; running → abort (LLM request and backoff, child processes); a translation already paid for is still written to the cache.
- `jobs:remove`: terminal jobs only (else `JOB_INVALID_STATE`). **Archives** the job instead of deleting it: the work dir goes, `jobs.archived_at` is set and `artifacts` shrinks to what the job detail still shows (see [Archived jobs](#archived-jobs)). Removing an archived job again does nothing.
- `jobs:clear-completed`: the queue's "Remove finished". Archives every `completed`, `completed-with-warnings` and `cancelled` job (the same as `jobs:remove` for each), in blocks of 100 jobs per transaction so a big batch never loads all its artifacts at once; their work dirs go too (a dir that fails to go is collected later, since an archived job should have none). Failed and interrupted jobs stay, since they still need a decision, and so does their batch.

### History and permanent deletion

- `jobs:history` pages through every finished job (`completed`, `completed-with-warnings`, `failed`, `cancelled`, `interrupted`), archived or still in the Queue, newest first by creation time. Without a text query it is an indexed `LIMIT/OFFSET` (`jobs_status_idx`) with an exact `total`. The `status` and creation-period filters apply in SQL.
- The text query has no index: the file name and the work/episode title live inside the `spec` JSON. It reads only those three extracted fields of the 2,000 newest matching jobs and compares them in memory (case and accent insensitive, file name without its folder), so `total` counts matches inside that window.
- `jobs:purge` deletes for good. By id it accepts any finished job; an active one (`queued`, `running`, `awaiting-confirmation`) is refused. By age it takes only archived jobs older than N days. The row goes first (a single `DELETE` that still checks the job is finished), then the work dir is removed. Deleted jobs no longer count in `/api/v1/stats`.

### Archived jobs

An archived job (`jobs.archived_at` set) is out of the Queue but still a row: cost (estimated and actual), model, preset, warnings, kept lines, the instructions sent to the AI and the coverage are all still there, and `/api/v1/stats` keeps counting it.

- **Kept in `artifacts`**: `preflight` (estimate, full coverage, prompt, samples; without the batch's `repeats`) and `archived.sourceLang`, the source language read from the extracted track, which `Job.translation.sourceLang` needs once `extract` is gone. Everything else is dropped: the step outputs (`probe`, `extract`, `translate`, `validate`, `write`, `mux`) and the retry markers (`patch`, `replace`, `reestimate`, `preconfirmed`). A job archived with no artifacts (created before archiving existed) opens the same way, with no review data.
- **Where it is hidden**: `jobs:list`, `JobManager.listByBatch`, batch counts and `batches:list`, the cache warm-up, `inputsInUse` and the paged API list (unless `includeArchived`). `jobs:get` and `jobs:preflight` still answer, and `Job.archivedAt` is set.
- **No way back to the queue**: `jobs:retry`, `jobs:retry-lines` and `jobs:retranslate` answer `JOB_ARCHIVED`, and `batches:retry-failed` skips it.
- **Batches**: the `batch_id` of an archived job keeps pointing at its batch. `BatchRepository.deleteOrphans` only deletes batches with no row in `jobs`, archived ones included, so a batch whose jobs are all archived leaves the list but stays in the database. `batches:remove` archives its jobs the same way.
- **Index**: `jobs_archived_created_idx (archived_at, created_at)` serves the Queue (`archived_at IS NULL` newest first) and the archived listing.
- Presets: the job stores a **resolved snapshot** of the preset (`spec.preset`, model and target language already decided, see [`presets.md`](./presets.md)), so editing the preset or updating the built-ins does not change a queued job or its retry; deleting a preset used by a non-terminal job → `PRESET_IN_USE`.

## Retry only the lines left in the original (`jobs:retry-lines`)

The result offers "Retry these N lines" when a translation left lines in the original language (`result.failedLines`). Only those lines go to the AI; everything else in the file (timecodes, tags, translated lines, unparsed blocks) is written back byte for byte.

```
completed-with-warnings ──retryLines(id, model?)──► queued (same job, attempt + 1)
  artifacts.translate.file  → renamed to patch-base.<ext>  (artifacts.patch.base)
  artifacts.patch = { base, cueIds (failed), previous { status, result, artifacts, subtitle?, mkv? } }
  preflight, translate, write, mux dropped; reestimate = true
preflight (scope = failed lines) → awaiting-confirmation (always) → jobs:confirm
translate (scope) → merge into base → write / mux replace the previous outputs in place
```

- **Kept translation.** A `translate`/`pipeline` job that ends with `failedLines` keeps its work dir (`keepsTranslation`), so the translated file is there for the retry. The 7-day housekeeping still removes it; after that `retryLines` answers `JOB_INVALID_STATE` (nothing to retry from).
- **Scope** (`LookupScope`, `memory/scope-lookup.ts`): `translationInput` reads the base, aligns it with the source by cue id (the id is the cue's ordinal; same count and same start/end per cue, else `JOB_INVALID_STATE`) and builds `{ cueIds, pinned }`: `pinned` is the translated payload of every other line, read from the base. `scopeLookup` cuts the full-document lookup (the context hash needs the previous line, so the lookup is always of the whole file) down to the scope: hits and misses of the scope only, copies regrouped by hash inside the scope, and the pinned lines as `context` (validated against the source skeleton). The context goes into `<context>` like cache hits but is never counted as a line of the job and never written to the Job Memory.
- **Cost before confirming.** `preflight` gets the same scope: `lines` counts only the scoped lines (`skipped`/`untranslated` 0, no `cleanup`) and `estimate.lineRetry = true`. The decision is always `needs-confirmation` (even without `confirmBeforeTranslate` and below the auto-confirm threshold), except when resuming an interrupted retry whose estimate was already accepted. The model can be changed there (`jobs:set-model`) or passed in `jobs:retry-lines`. `deferConfirmToBatch` is cleared: the batch has finished, the confirmation is the job's.
- **Merge** (`mergeRetriedLines`): the base document with only the nodes of the scoped cues replaced by the new translation (`applyTranslation` only changes nodes). Lines that fail again stay as they were. Consistency is recomputed on the whole file; the `auto-fixed` warning is not repeated.
- **Outputs replaced in place.** `write` copies over the subtitle published before (`patch.previous.subtitle`, atomic rename, never the source); `mux` writes `.partial` and renames it over the MKV the job wrote before (`patch.previous.mkv`). Until that rename the old files are untouched.
- **Job Memory.** New translations are committed per chunk as in any job, under the key of the model used for the retry. The pinned lines are not re-committed.
- **Result** (`lineRetryResult`): the result of the file (`usage`, `cache`, `preflight`, `cleanup`) stays as it was; `outputs`, `failedLines` (what is still in the original), `consistency` (and `consistencyDismissed` cleared) are updated, and `lineRetry = { lines, translated, usage }` records the last retry, with the cost summed across all retries. `artifacts.patch` is removed when the job ends.
- **Cancel** (in the review, queued or while translating): the job goes back to its previous status, result and artifacts (`restoreLineRetry`); what was already paid is added to `lineRetry.usage`. Translations accepted before the cancel are in the Job Memory, so the next retry gets them from the cache.
- **Failure** → `failed`, with the previous result (the outputs are still listed) and the error; **shutdown** → `interrupted`, same result. `jobs:retry` resumes the retry (the patch is still in the artifacts). The published files are never half written: every final file goes through `.partial` + rename.

## Shutdown and housekeeping

- The `jobs` disposer is registered last (runs first): abort every job, wait up to 5 s, mark leftovers `interrupted`; then sidecars, Job Memory and the database close.
- `dispose()` is idempotent and also waits for a queue pass in flight: `start()` re-checks `disposed` after each `await` (`mkdir`, the `running` write), so a pass caught mid-I/O never reaches `runner.run()`; a job whose `running` write already landed goes back to `queued`. Jobs that made it into `running` before the flag are aborted again once the pass settles.
- After the wait (finished or timed out) the manager is **sealed**: the leftover `running` rows are marked `interrupted` (rows that reached a final state at the deadline are left alone), and from then on late callbacks (`fail`/`finish`/`pause`/`hold`, `onStep`, `onArtifacts`, `onProgress`), woken when the sidecars are killed, neither read, write nor emit. They log one `settled … after shutdown` line instead of throwing on the closing database; the next boot handles whatever stayed `running`.
- Garbage collection (`JobManager.collectGarbage`): work dirs without a job row, dirs of terminal jobs finished more than 7 days ago, and batches with no job left are deleted. It runs at boot and in the periodic maintenance below.
- Periodic maintenance (`services/periodic-maintenance.ts`, wired in `createAppCore().start()`): for long-lived processes (the headless server), 10 minutes after boot and then every 24 h it runs the job garbage collection, the expired `media_cache` prune ([media-context](./media-context.md#cache-cached-providerts-table-media_cache)) and the `cache/opensubtitles` prune ([subtitle sources](./subtitle-sources.md#cache-cleanup)), one after the other, each failure logged without stopping the next. With a job running (`isBusy()`) the round is skipped and retried an hour later. One `unref()` timer at a time, so it never keeps the process alive; its disposer is registered after `jobs` (runs before them) and waits for a round in flight, so the database never closes mid-`DELETE`.
- `isBusy()` (any job running) blocks the Job Memory prune.

## Paths and security

Paths only come from the native dialogs (`dialog:open-files`, `dialog:open-folder`) or drag & drop (`window.api.files.pathFor(file)` = `webUtils.getPathForFile`); in the server version, from the volume browser, checked against the mounted media volumes ([server.md](./server.md#web-ui)). Main revalidates every path in `jobs:create` / `media:probe` (`media/path-guard.ts`): absolute, resolved symlinks, regular file, extension allowlist (`.mkv .mp4` / `.srt .ass .ssa .vtt`) checked on both the given and the real path, readable, subtitles ≤ 50 MB. The source's folder must be writable, since outputs go there: otherwise `jobs:create` fails with `OUTPUT_NOT_WRITABLE` (a read-only volume in Docker, for example). Other errors: `INVALID_PATH` with a stable reason (`relative`, `not-found`, `not-a-file`, `extension`, `too-large`…).

## Batch mode (`src/main/batch/`)

A batch groups independent jobs created together; it executes nothing itself. Kinds: `extract`, `translate`, `pipeline`, `mux` (one `mux` job per MKV, with its paired subtitles). Every kind has a screen: Translate (`translate` / `pipeline`, "Several files or a folder"), Extract and Mux ("Select several files"); see [`renderer.md`](./renderer.md#translate-several-files-batch).

```
dialog:open-folder | dialog:open-files (multiple) | drag & drop
  └─ batches:plan   scan (folder or files) → probe videos (4 in parallel) → automatic selection
  └─ UI shows the plan; the user adjusts tracks / drops files
  └─ batches:create resolve + validate EVERY item, then one transaction: batch + all jobs (queued)
```

- **Scan** (`scan-files.ts`): folder from the native dialog, optional recursion, natural order (`ep2` before `ep10`), root files before subfolders, hidden entries skipped, symlinked directories not followed, at most 2,000 files and 10 levels (`truncated` in the plan). Every file goes through the same path guard as single jobs; loose files the guard rejects come back in `plan.rejected` with the reason.
- **Automatic track selection** (`track-selection.ts`):
  - `pipeline`: one source, embedded track or loose subtitle next to the video, by the single rule of [Choosing the source](./subtitle-sources.md#choosing-the-source): preferred source language (setting `tracks.preferredSourceLangs`, default `['en']`, list order, `en-US` matches `en`) → not forced → ASS/SSA before SRT → dialogue before signs/songs → embedded before loose on an exact tie → most events → lowest id. A loose source goes to the item as `subtitle`, not as a track.
  - `extract`: every supported text track.
  - Files without a usable track stay in the plan with `skipped` (`no-subtitle-track`, `no-supported-track`, `probe-failed` + `error`).
- **Cleanup**: the batch-level `cleanup` goes to every `translate` / `pipeline` job (see [subtitle cleanup](#subtitle-cleanup-cleanup)); works have no override.
- **Create** (`batch-service.ts`): all items are resolved (`resolveJobSpec`, 4 in parallel) before anything is written; one bad item rejects the whole batch (`INVALID_INPUT`, message `item N: …`, always the first failing item in plan order). `translate`/`pipeline` take batch defaults `presetId`, `model`, `targetLang`, `notes` (each falls back to Settings: `translation.defaultPresetId` / `defaultModel` / `defaultTargetLang`; missing → `MODEL_NOT_SET` / `TARGET_LANG_NOT_SET`).
- **Works** (`groups`): the unit of context of a translate batch. `groups[]` (`BatchGroup`: `name?`, `media?` TMDB ref, `presetId?`, `model?`, `targetLang?`, `notes?`) and `items[].group` (index), with `items[].season`/`episode` for series. A group's settings replace the batch defaults for its files (notes too: an empty string means no notes); `media` comes only from the group, so files without a group, or in a group without `media`, carry no media context. The TMDB lookup goes through the same `MediaLookupSource` as single jobs (a lookup failure is logged and the job runs without it). Unknown group index or `groups` on an `extract` batch → `INVALID_INPUT`. The groups are kept in the batch's `options` JSON; `Batch.works` lists the names of the groups with `media`, and the UI titles the batch with them joined by bullets (`Frieren • Dandadan`) instead of the folder name.
- **Mux batches** (`kind: 'mux'`, `mux-pairing.ts`): `batches:plan` scans videos **and** subtitles (`.srt .ass .ssa .vtt`) from a folder or loose files, without probing, and returns `BatchMuxPlan`: `items[]` = `{ video, subtitles[] }` (1..32, natural order, each with `language` and `matchedBy`), `unmatchedVideos`, `unmatchedSubtitles`, `rejected`, `truncated`. Pairing is deterministic (no edit-distance guessing):
  1. Same folder and same base name, case-insensitive, ignoring language/flag suffixes on the subtitle (`X.mkv` ↔ `X.pt-BR.srt`, `X.en.forced.ass`, `X.srt`). A `Subs/` or `Subtitles/` folder next to the video counts as the video's folder.
  2. Otherwise, same folder and same season/episode taken from the file names with the shared release-name parser (`src/shared/release-name.ts`) (`S01E05`, `1x05`, or absolute anime numbering `Show - 28`).
  3. More than one candidate video (two files with the same base name or the same episode) is **ambiguous**: never resolved here, the subtitle goes to `unmatchedSubtitles` for the UI to place. A subtitle beyond the 32nd of a video also lands there.
  - Language comes from the filename suffix (`.pt-BR`, `.en`), `und` without one; the user edits it before `create`. `und` is a valid language for the mux job.
  - `batches:create` takes `items: { video, subtitles: { path, language, name?, default? }[] }[]` plus the batch-level `options` (`setDefault`, `keepOriginalSubtitles`; `alsoWriteSubtitle`, `outputMode` and `extractNaming` are ignored). Every item is resolved before the transaction (same `resolveJobSpec` as the single mux job); a bad item, a repeated video, an item of the wrong shape for the kind, or `groups` → `INVALID_INPUT` (`item N: …`). Subtitle parsing is validated in the job (`validate` step, `INVALID_SUBTITLE`), as in the single mux. Preset/model/language/notes/media settings do not apply.
  - Output: the source MKV itself, replaced (an MP4: `<base>.mkv` next to it). FIFO, cancel and remove behave as in the other kinds.
- **Output options** (`batches:create` `options`): `outputMode` (`pipeline`, default `mux`; `alsoWriteSubtitle` is the deprecated alias) and `extractNaming` (`extract`); both forwarded to every item's job.
- **Output**: always next to each source, replacing a file of the same name (see [Name collisions](#pipeline-output-mode-optionsoutputmode)).
- **Order**: jobs keep the plan order in the FIFO queue (staggered `created_at`).
- **Cache warm-up** (`jobs/warmup.ts`, applied by the `JobManager` queue): in a `translate` / `pipeline` batch, jobs that share the Job Memory key except `context_hash` (`target_lang`, `model`, `prompt_hash`, `media_scope`, see [`job-memory.md`](./job-memory.md#key)) form a **cache group**. The first file of each group (season/episode of the work, otherwise natural file-name order) translates first; the others start translating only after it has written its translation, so lines repeated across episodes (opening, ending, signs) are translated once and come back as hits.
  - Only the translate step waits. A follower still runs probe, extract and preflight (the batch total needs its estimate), then the runner asks `holdBeforeTranslate` and, while the first file is still to translate, returns `held`: the job goes back to `queued` (no `startedAt`, nothing shown beyond "queued") with its earlier artifacts saved, and the slot is freed. The queue then skips a held job that already has its preflight, so it does not occupy a slot while waiting.
  - Release: as soon as the first file saves its `translate` artifact (every chunk is already in the cache by then), the queue runs again, without waiting for `write` or `mux`. The first file also releases its group whenever it is not about to translate: `failed`, `cancelled`, `interrupted`, completed, or waiting for confirmation. Nothing waits on a file that will not translate now.
  - Groups are computed from the database on every queue pass, so a restart follows the same rule: a first file left `interrupted` releases the rest, and retrying it makes the still-queued followers wait again.
  - `batches:confirm` (and the automatic confirmation of the total) re-queue every job of the batch before the queue runs (`confirmMany`), so a follower is never picked before its first file is back in the queue. `batches:retry-failed` does the same for its jobs (`retryMany`).
  - **Extra lanes for the first file**: when its translation starts, the runner asks `laneShare` (`warmupLaneShare`): its own queue slot plus one per file of the same group waiting for it (`queued`, or `running` up to the translate step), capped by `jobs.concurrency`. Those slots would otherwise belong to the waiting files. The translate step passes it to `translateDocument` (`laneShare`), which turns it into more lanes (see [`llm.md`](./llm.md#lanes-parallel-translation)). Every other job (single jobs, followers, files outside a group, the first file once nobody waits) gets 1, i.e. the usual `llm.concurrency.perJob`. Logged as `warm-up: first file of its cache group, N queue slots for translation`. The queue pump, `holdBeforeTranslate` and `laneShare` read the batch through `JobRepository.warmupRowsByBatch`, a light projection (id, status, spec, `createdAt` and only the `patch`/`translate` markers of `artifacts`), and `warmupLaneShare` computes the group keys once per call (Map lookups, no per-job rehash).
  - Not part of it: jobs outside a batch, `extract` and `mux` batches, jobs with `memory: 'skip'` (they ignore the cache, so waiting would not save anything), and a retry of only the lines left in the original. Different groups, and different batches, still run in parallel under `jobs.concurrency`.
- **State**: `Batch.counts` per job status, `total`, `state: active | finished`.
- **Reading a batch's jobs**: `batches:jobs`, `batches:confirm`, `batches:retry-failed`, `batches:cancel` and `settleTotal` read the batch through `JobManager.listByBatch` (`JobRepository.byBatch`, `jobs_batch_status_idx`, newest first). Never through `jobs:list`, which is capped at the 200 most recent jobs: a batch of up to 2,000 files, or one whose jobs fall outside the 200 most recent, would lose jobs (and leave them in `awaiting-confirmation` after a confirm).
- **Listing batches**: `batches:list` runs three queries whatever the number of batches: the batches, `BatchRepository.countsMany` (one `GROUP BY batch_id, status`) and `JobManager.awaitingPreflights` (below). `batches:get` uses the same projection for one batch.
- **Cancel**: queued jobs first (so the queue cannot pick the next item of the same batch), then running ones.
- **Remove**: only when no job is active; archives the jobs (work dirs deleted, see [Archived jobs](#archived-jobs)). The batch leaves the list.
- **Retry the failed files** (`batches:retry-failed`): the `failed` and `interrupted` jobs of the batch go back to `queued` in the same batch, each as in `jobs:retry` (same spec and `memory` choice, `attempt + 1`, resuming from the first step that does not verify). Completed and cancelled jobs are left alone; with nothing to retry, the batch is returned unchanged. `JobManager.retryMany` re-queues them all before the queue runs, like `confirmMany`. The total was already decided (`totalDecided`), so a retried file that does stop for confirmation waits for the user.
