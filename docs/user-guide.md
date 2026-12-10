# User guide

How to use BakaSub day to day. For installation see the [README](../README.md); for problems see [`reporting-issues.md`](./reporting-issues.md).

## The sidebar

In the order you use it: **Translate**, **Library** (**Series** and **Movies**; only in Docker/server mode, shown when Sonarr or Radarr is enabled), **Queue**, **Extract**, **Mux**, **Presets**, **Models** and **Settings**. The number beside Queue counts the jobs that need you (waiting for your go-ahead, failed or interrupted); it is not there when nothing does. Languages is part of Settings → Translation, and the logs open from Settings → About and from **Show logs** in a job. From a job, the logs open on that job's warnings and errors when it has any, otherwise on all of its lines; change the level to see everything.

## Concepts

- **Job**: one unit of work (extract, translate, mux, or the full pipeline for a video). Jobs run in the background and live in the **Queue**.
- **Batch**: many files at once. It creates one job per file.
- **Preset**: the _style_ of a translation (media type, fidelity, style instructions, glossary). The model and the target language are chosen per job.
- **Video tools**: mkvtoolnix and ffmpeg, external programs. BakaSub uses the ones installed on your system or downloads its own. mkvtoolnix reads MKV and [MP4](#mp4-videos) files and writes MKV files; ffmpeg extracts subtitles from MP4.
- **Translation cache**: translated lines, saved on your computer.

## First run

The first-run setup has two screens, three when the video tools are missing:

1. **OpenRouter key** (required). Create one at [openrouter.ai/keys](https://openrouter.ai/keys) and add credits, or use free models. The key is checked before it is saved and stored encrypted with your OS keyring when there is one; if there is none, the app warns you that it is stored without OS protection. The key can be replaced but not removed, because the app needs it.
2. **Defaults**. BakaSub proposes a model and a language, and **Change** opens the list for each. The model is the first of **Recommended for subtitles** (a short list chosen for translating subtitles, see [Recommended models](#recommended-models)) and shows the estimated cost of a 40-minute episode (about 800 lines, counted with the real BakaSub prompt and OpenRouter's current prices; hover it for the price per 1M tokens). The language is your app or system language, unless you translate from it; then you choose one. Changing opens the full list: favorites on top, **See all models** for the whole OpenRouter catalog with its filters, and your target languages with a default.

**Video tools.** BakaSub checks for mkvmerge and mkvextract when it starts, without downloading anything. If they are [already installed](#video-tools) on your system, there is nothing to do. If not, a third screen, **Video tools**, follows the defaults: it lists the tools and downloads mkvtoolnix when you choose **Install tools**, after you confirm a dialog that lists the tools, their versions and where they come from. The screen is optional. Subtitle files work without the tools, and you can install them later in Settings.

**TMDB key** (optional). It is not part of the setup. After your first translation is done, a notice on Translate and Queue invites you to add a free TMDB key, which enables movie and series details (synopsis, episode, artwork) to improve translations. **Not now** hides it for good; the key can be added any time in Settings → Keys.

Everything can be changed later in Settings and Models.

## Translate

**Translate** has two modes: one file, or several files / a folder.

### One file

Drop a file or pick one. A subtitle file (`.srt`, `.ass`, `.ssa`, `.vtt`) is translated directly. A video (`.mkv`, [`.mp4`](#mp4-videos)) goes through the full pipeline: pick the source track, translate, and write the result.

Steps:

1. **File**, and for a video the **track**. Image-based tracks (PGS, VobSub, DVB) and unsupported formats are listed but disabled, with the reason. When the video has a single track that can be translated, it is chosen for you and the step is skipped: the summary shows it (for example "English · ASS · Change") and **Change** opens the step again. With two or more, the step opens with one preselected from the languages you translate from (Settings → Translation). If the video has **no subtitle that can be translated**, bring one in right there: choose a subtitle file you already have, or **search OpenSubtitles** (see below). The same two options are available, as "Use another subtitle", when the video does have tracks. Subtitle files in the video's folder whose name starts with the video's name (`.srt`, `.ass`, `.ssa`, `.vtt`) are listed with the tracks, tagged "File in folder"; an earlier BakaSub output is not offered. When the video has one translatable source in total, embedded or loose, it is chosen for you. With several, a video track wins over a loose file of the same language, forced flag and format. A video with only image-based tracks (PGS, VobSub) and no subtitle file next to it opens this step with your own file and OpenSubtitles as the way forward.
2. **Preset and context**. The preset can be suggested from the movie/series the app identifies from the file name (TMDB). Pick the model and target language (defaults are prefilled) and optionally write **notes** for the AI: synopsis, characters, tone (up to 4,000 characters). A line below shows the [subtitle cleanup](#subtitle-cleanup) in use ("Cleanup: remove hearing-impaired text · Change"); **Change** opens its options.
3. **Output**. For a video, what to write: the subtitle embedded in the video itself, the subtitle file only (players load it by itself when it shares the video's name and folder), or both. Then a preview of the final file names. Everything is saved next to the source and replaces a file with the same name. Embedding changes the MKV itself, with no copy; translating it again into the same language replaces the earlier translated track. An MP4 is saved as an MKV next to it. **More options**, collapsed, with a line that sums up their values: set the new track as default and keep or drop the original subtitles; when the source was a subtitle from outside the video, also add that original subtitle to the MKV. Dropping the original subtitles removes them from the file for good, and the screen says so when you turn that option off. If the source folder is read-only, the job does not start and says so. If another program has the video open (a player, for example), the video cannot be replaced: close it and retry.
4. **Review cost** (see below), then confirm.
5. **Progress and result**. While it runs, one line says how many lines are done and about how long is left ("621 of 635 lines · about 1 min"), with the cost so far. The time left appears once there is enough pace to estimate it, and counts only the lines sent to the AI, not the ones from the cache. At the end you see the status (done, done with warnings, failed, cancelled), the files created (with **Show in folder**) and the cost next to the estimate: "Cost US$ 0.021 · estimated 0.015–0.026". Below come the line count, the lines kept in the original language and the warnings. **Details** holds the model, preset and languages used, and what was sent to the AI (the prompt).

**Retrying lines kept in the original.** **Retry these N lines** sends only those lines to the AI, with the rest of the file as context. It stops at the cost review first, where you can pick another model. The rest of the file stays exactly as it is (timecodes, tags and the lines already translated), and the files are replaced in place. Cancelling, before or during the retry, leaves the job and its files as they were. The result then says how many lines went in and what the retry cost. The option is available up to 7 days after the job ends.

What you filled in stays when you switch pages. Closing the app does not lose jobs: they are saved, and ones that were running are marked **interrupted** so you can retry them.

#### Searching OpenSubtitles

The search needs your own free OpenSubtitles API key (Settings → Keys; the in-app guide shows how to get one, and the search dialog asks for it the first time). It starts on its own from the file: a fingerprint of the video plus the title, season and episode read from the file name. Those fields are filled in as soon as the dialog opens. You can change the title, numbers and languages and search again.

- **Made for this file** marks subtitles made for this exact video file: their timing matches. Other results match by title and may be out of sync; BakaSub does not adjust timing. A note above the list says so. When no result has the mark, it warns that sync is not confirmed.
- A result without the mark whose frame rate differs from your video’s shows both values (fps), since it may be out of sync. Matching rates do not guarantee sync: another cut or opening also shifts the timing. Some results and videos do not state a frame rate, so no warning is not a confirmation. You can still download any result.
- **Machine translated** results are a poor source to translate from.
- Downloads are limited per day by OpenSubtitles (searching is not). Signing in to your OpenSubtitles account in Settings → Keys raises the limit. A subtitle already downloaded is kept for 30 days after you last pick it and costs nothing to pick again in that time.

Several files or a folder (below) do not search OpenSubtitles: videos without a usable subtitle are skipped there.

### Several files or a folder

Pick a folder (optionally including subfolders) or several files. The app scans them, picks tracks automatically from your preferred languages and groups files into **titles** (movie or series), each with its own TMDB context, preset and settings. When all the files are one title, the **Files** step says so ("1 title recognized: …", with **Change** to pick another) and the **Titles** step is skipped; **Preset and context** is then the same form as for a single file. Without a TMDB key, the **Titles** step offers to add one, like the single-file wizard; once it is saved, the files are recognized and regrouped by title. Tracks are picked from your preferred languages among the video's tracks and the subtitle files in its folder (same ranking as the single-file wizard); a video with only loose subtitle files is translated from one of them, and the **Tracks** step says why a file was left out (no subtitle at all, or only image-based tracks such as PGS or VobSub). OpenSubtitles is not available in a batch. You review the plan, exclude files, change tracks, then create the batch. Creating a batch is all-or-nothing: if one item is invalid you are pointed to the file to fix or drop. Each file is saved next to its source, as in the single-file wizard. The [subtitle cleanup](#subtitle-cleanup) is one choice for the whole batch.

## Subtitle cleanup

Optional changes made to the subtitle before it is translated, for SRT and WebVTT only (subtitle files or video tracks). Choose them with **Change** on the cleanup line of the **Preset and context** step (in a batch, the same line on its preset step, one choice for the whole batch). The choice is saved in Settings as the default for every translation, and all are off the first time. The cleanup is applied before the cost estimate.

- **Remove hearing-impaired text**: everything in brackets or parentheses, **even when it is spoken**, and speaker labels in capitals at the start of a line (`JOHN:`). Capitals without brackets or a colon (`DOOR SLAMS`) stay.
  - **Keep song lyrics** (on by default) keeps text marked with `♪` or `♫`. Turn it off to remove lyrics too.
- **Remove style tags**: italics, bold, colors, fonts and the like. Position tags and WebVTT cue settings stay.
- **Remove emoji**: `♪ ♫ ♥ © ® ™` stay.

A line left without text is removed from the output. The source file is never changed, and an original subtitle you add to the MKV goes in as it is. The cost estimate is made on the cleaned subtitle, and the line count shows how many lines the cleanup removed and changed. If it would remove every line, the job fails before anything is sent: create it again with fewer options.

ASS and SSA subtitles are not cleaned, so their positioning stays intact: the options are disabled when there is nothing else to translate, and a mixed batch leaves those files unchanged.

## Cost review and confirmation

Before anything is billed, each translation stops at **awaiting confirmation** and shows:

- **With a cost**: the estimated **cost range** (or "Free", or "Variable price" when only tokens can be estimated), then one line with the lines that go to the AI, from the cache and repeated. **Translate** confirms; **Cancel** drops the job.
- **At no cost** (every line already in the cache, or no lines to translate): one sentence says so, and the button is **Create subtitle**.
- **Choices on one line**: model, preset and languages (`EN → PT-BR`; the source is the language of the track, or "Auto" when unknown). The model can be changed here, from your favorites: the estimate is redone. **Manage models** opens the Models page.
- **Cache**: "Translate again without the cache" re-estimates with every line going to the AI, and the new translations replace the saved ones; the new cost is shown before you confirm. "Use the cache" goes back. This is the only place the option lives. In a batch it applies to every file.
- **Warnings, only when there is something to say**: free quota short or unknown; TMDB details that could not be fetched; a subtitle from OpenSubtitles that may be out of sync (no "Made for this file" mark, or a different frame rate); a doubtful encoding or syntax problems in the subtitle file; the **lines kept in the original**, with line, timecode, reason and text. Untranslated lines are kept as they are, never silently dropped.
- **Details**, collapsed: the **line count** (lines in the file, removed by cleanup, nothing to translate, kept as is, from the cache, repeats, sent to the AI), requests and tokens, the model and the date of the price catalog, a note when the model counts tokens differently (the estimate is approximate), what the AI receives, the encoding of the subtitle file, the lines with nothing to translate (` ♪♪`, ASS drawings…) and the logs.
- **Retrying some lines**: one line says that only those lines go to the AI and the rest of the file stays as it is. The cost covers only them. **Cancel** returns to the result; there is no **Back to adjust**.
- **Back to adjust**, when you came from the wizard: drops the job, which had sent nothing, and returns to the wizard with your choices.

A batch has the same screen, once for the whole batch: the total cost and **Translate all** first, then the files. A season is confirmed once, on the total. A line sent to the AI by more than one file of the batch (same title, model, preset and language) is counted once in the total, as **repeated in the batch**: the first file translates it and the others take it from the cache. Each file's own line count stays as if it were alone. With **Translate again without the cache**, every file pays in full. **Translate all** waits until every file has its estimate. **Back to adjust** drops the batch, which had sent nothing, and returns to the wizard with your choices. When files fail, **Retry the failed files** puts only those back in the queue, in the same batch.

By default only a translation that costs nothing starts without asking. In Settings → Translation you can set a cost below which it starts without asking (for a batch, the total of all its files). Jobs awaiting confirmation survive restarts.

**Cancelling** stops the job immediately, but some providers keep generating (and billing) a request already in flight, so the final cost can include interrupted generations.

## Extract

Pick a video and one or more subtitle tracks. The files are saved next to the video and replace files with the same name. **File names**: _Player-compatible_ (default) names files `<video>.<lang>.<ext>` so players find them; _With the track id_ adds the id instead. Several tracks of the same language get a numeric suffix. A batch mode handles many videos at once.

## Mux

**Mux** (the screen is called **Add subtitles to a video**) embeds subtitle files in a video. Pick a video and one or more subtitle files. For each subtitle set the language (guessed from the file name suffix, e.g. `ep01.pt-BR.ass`; `und` is allowed), the track name, and which one is default (at most one). Options: set the new subtitle as default, and keep the original subtitles. The subtitles go into the video file itself, with no copy (an MP4 is saved as an MKV next to it). The batch mode pairs videos with subtitle files by base name or by season/episode and lets you move, drop or reassign pairs.

## MP4 videos

MP4 works as a source in Translate, Extract and Mux, with one file or several. BakaSub never writes MP4: the video with the subtitles is an MKV next to it, and the MP4 is not changed.

- **Extracting needs ffmpeg.** If it is not available, the screen offers to download it (with your consent) before you can start. Muxing, and translating with a subtitle from outside the video, do not need it.
- **Extracted subtitles are SRT.** Italics and bold stay. Position, colors and other styling can be lost.
- **Subtitles already inside the MP4 lose formatting in the new MKV.** They are kept without italics, bold or other styling. Turn off keeping the original subtitles to leave them out. TTML tracks are not listed and do not go into the MKV.
- **Only text subtitles can be extracted.** If the subtitles are burned into the picture, stored as images, or there are none, use a subtitle file of your own or [search OpenSubtitles](#searching-opensubtitles) in Translate.
- **No frame rate warning.** The frame rate of an MP4 is not read, so OpenSubtitles results are not compared against it.

The screens warn about the formatting before you start, and the result of the job repeats it.

## Queue

Every job is a row in the Queue table: episode (title and season/episode, with the file name), status, lines, cost and time. A running job shows its progress and, when it is paused, why (rate limit or retry), and a job waiting for your go-ahead has **See cost** in its row. A batch is one row with its name, where it stands, its totals and how long it has run. Click it to list its files below, one row each; a batch with files that need you opens on those only, with **See all N files** under them. While files of a translation batch wait for your go-ahead, **See cost** in the batch row opens its cost review, where they are all confirmed at once. The tabs **All / Active / Needs you / Done** filter the table and show how many jobs are in each. "Needs you" means awaiting confirmation, failed or interrupted; "Done" holds jobs that ended successfully, with or without warnings, so a cancelled job is listed under All only.

Select a row to see the job's progress, cost, outputs, warnings and untranslated lines in a panel on the right. Available actions depend on the state: confirm, cancel, retry (resumes from the step that failed), remove. **Remove** and **Remove finished** (done and cancelled jobs; failed and interrupted ones stay) take jobs off the Queue and delete their working files, but keep them in History: their cost, model, preset and warnings, and the totals shown on the homepage, do not change. A job removed this way cannot be retried. Under **Task logs** in the panel, the job's log lines show while the log files still have them; after that, the warnings and errors saved when the job ended stay, and **Export** saves the job's lines with your API key hidden and your home folder replaced by `~`. Errors come with an action when possible (for example, no credits opens the OpenRouter credits page, missing tools offers to install them).

The status bar shows running jobs, jobs awaiting confirmation (a link to the Queue), the session cost and a countdown when the app waits on rate limits. It warns about missing video tools or API keys, with a link to fix them.

### History

The **Queue / History** switch at the top of the Queue screen lists every finished job, newest first, including the ones you removed from the Queue. Search by file or title and filter by outcome; **Show more** loads older jobs. Selecting a job opens the same panel, read-only: no retry or other run actions, and **Open folder** tells you when the file is gone. **Delete from history** removes one job for good, after you confirm; it no longer counts in the statistics (cost, jobs, lines) and cannot be undone.

To delete old jobs in one go, use Settings → Translation → **Job history**: choose an age (30, 90, 180 or 365 days) and **Delete**. Only jobs removed from the Queue that long ago go; jobs still in the Queue stay.

## Presets and glossary

Four built-in presets (**Movie, Series, Anime, Documentary**) are read-only: they show a summary, and **Duplicate to edit** makes your own copy. A custom preset has:

- a name and media type, a **fidelity** (Faithful, Balanced or Free; the exact number is under Advanced) and style instructions. Write the style instructions in English whatever the target language;
- a **glossary**: source term, optional translation and optional rule, sent to the AI as rules it must follow. Useful to keep honorifics (`-san`, `-sensei`), names and jargon. After a translation, the result lists recurring terms that were translated in different ways, so you can save the translation you choose to the preset;
- **Export** on each preset, and **Import**, as JSON (with rename or skip when a name is taken).

Changes you have not saved stay in the editor when you open another preset or another screen, and a dot marks that preset in the list. **Save preset** keeps them; **Discard changes** goes back to the saved version. Closing the app drops them.

A preset in use by a queued or running job cannot be deleted.

## Recommended models

**Recommended for subtitles** lists three models, chosen for reliable subtitle translation at a low cost:

- **DeepSeek V4.1 Flash** (`deepseek/deepseek-v4.1-flash-1017`): the cheapest. It is the model BakaSub proposes first.
- **GPT-5.6 Luna** (`openai/gpt-5.6-luna`): the best reading.
- **Gemini 3.1 Flash Lite** (`google/gemini-3.1-flash-lite`): the fastest.

The list uses fixed model versions. A "Latest" model can switch to another model, and another price, without notice, so avoid those for subtitles.

Prices change: the [cost review](#cost-review-and-confirmation) shows the estimate for the model you pick. Any model in the OpenRouter catalog still works.

## Settings

Five tabs on the desktop app. **Integrations** is a sixth tab that exists only in Docker/server mode.

- **General**: app language (system, English, Português do Brasil), **Artwork in the background** and system notifications. Artwork in the background (on by default) shows, dimmed, the artwork of a title in the queue behind screens that have none of their own (Presets, Models, Settings, Extract, Mux). One title is drawn each time BakaSub opens; with no artwork in the queue the background stays plain. Notifications appear only while BakaSub is in the background (never while its window is in front): a file is done, failed or waits for cost confirmation; a batch is done or waits for confirmation (one notification per batch); a new version is available. Each category can be turned off, or all of them at once. Clicking a notification brings the window back on that job, batch or the About panel.
- **Translation**: **Translate from** (the languages you expect in video tracks, in order: the first match is the source when a track is picked automatically) and **Translate into** (your target languages, with a default); default preset; the cost below which a translation starts without asking; and the translation cache: size on disk, number of lines, last used date. You can remove lines not used for a number of days, or remove everything. Removing is disabled while a job is running.
- **Keys**: OpenRouter, TMDB and OpenSubtitles (API key, plus an optional account sign-in for a bigger daily download limit). The OpenSubtitles API key and password are stored encrypted with your OS keyring when there is one; if there is none, once the API key is saved the app warns you that both are stored without OS protection. Signing in still works.
- **Integrations** (Docker/server mode): connect BakaSub to Jellyfin, Bazarr, Sonarr and Radarr. See [Integrations](#integrations-docker--server-mode).
- **Advanced**: settings for every model (jobs at the same time, parallel requests per file, attempts and waits), then **Paid models** (simultaneous requests, requests per minute) and **Free models** (today's quota as a status line, tier, simultaneous requests, requests per minute). Values outside the recommended range show a warning but are allowed. Then detailed logs, and the video tools (where each tool comes from, with its path or downloaded by BakaSub, its version, installing what is missing and checking again; see [Video tools](#video-tools)). "Restore defaults" is at the top and resets only the Advanced values.
- **About**: version, platform, data folder, update panel (check, download, restart; every step is an explicit click), and the button that opens the logs.
  When a new version is found at startup, a dialog shows the version, date, size and release notes; "See details and update" opens this panel, "Later" hides it until the next start.

## Integrations (Docker / server mode)

Integrations connect BakaSub to your media server, subtitle manager and library manager. They exist only in Docker/server mode and are off by default. Set them up under **Settings → Integrations**.

For each service:

1. Turn on **Enable** and fill in **Server URL**: `http://` or `https://`, with no username or password in it. On a shared Docker Compose network, use the container name, such as `http://jellyfin:8096`.
2. Paste the **API key**. Each section below says where to find it.
3. Click **Test** and, once it passes, **Save**. Nothing is stored until you save.

The key is write-only. After saving, BakaSub shows **Key saved** with **Replace key** and **Remove key**, and never shows the key again.

After each job that writes a subtitle or MKV file, BakaSub tells the services you turned on which files changed. Jobs that finish close together share one notice.

If a service is offline, the job still finishes. The failure appears on that service's screen, and BakaSub does not retry.

**Path mapping.** Leave it empty when BakaSub and the service see the same paths. When both read the same host folder under different paths, click **Add mapping**, enter the two prefixes and **Save**. The direction depends on the service. You can use `*` to match any subfolder in a folder (for example, `/mnt/*/anime`); put `*` on both sides if you want to keep the matched folder name.

### Jellyfin

Jellyfin scans only the affected files right away instead of waiting for its scheduled scan.

- **API key:** in Jellyfin, as an administrator, open **Dashboard → API Keys**, click **+** and copy the token.
- **Default port:** `8096`. **Test** shows the server name and version, and lists your **Jellyfin libraries**.
- **Path mapping:** from **In BakaSub** to **In Jellyfin**. If BakaSub mounts your media at `/media/anime` and Jellyfin at `/data/anime`, add `/media/anime` → `/data/anime`. A side-by-side box shows the folders each side sees. [Compose example](./docker.md#jellyfin-with-different-volume-paths).
- **Library refresh:** shows the latest update. **Refresh libraries** asks Jellyfin for a full scan, useful after changing mappings or an offline failure.

### Bazarr

Bazarr scans only the affected series or movie, so it finds the new subtitle instead of downloading another. BakaSub never asks Bazarr to search for or download subtitles. Sonarr and Radarr are not required.

- **API key:** in Bazarr, open **Settings → General → Security**.
- **Default port:** `6767`. **Test** shows the Bazarr version.
- **Use Embedded Subtitles:** if this is off in Bazarr (**Settings → Subtitles**) and the subtitle is only embedded in the MKV, Bazarr may download another. BakaSub warns you here. Turn it on, or also write a subtitle file in the **Output** step.
- **Path mapping:** from **In Bazarr** to **In BakaSub**. **Server folders** lists the BakaSub paths to copy. Files that match no series or movie in Bazarr are skipped. [Compose example](./docker.md#bazarr-with-different-volume-paths).
- **Library coverage:** with Bazarr on, **Series** and **Movies** follow Bazarr's language rules. See [Library: Series and Movies](#library-series-and-movies).
- **Disk scan:** shows the latest scan.

### Sonarr and Radarr

Sonarr (v3 or v4) and Radarr (v3 or newer) let you browse your series and movies and see what lacks subtitles in your target language. After each job, BakaSub asks for a rescan of that title only.

- **API key:** in Sonarr or Radarr, open **Settings → General → Security**.
- **Default ports:** `8989` for Sonarr, `7878` for Radarr. **Test** also loads root folders and tags.
- **Path mapping:** from **In Sonarr** or **In Radarr** to **In BakaSub**, one list per service. **Server folders** sits beside the root folders so you can copy the prefixes. [Compose example](./docker.md#sonarr-radarr-and-jellyfin-with-different-volume-paths).
- **Target languages:** **Default target language** is the favorite language for that service, or **BakaSub default**. **Override by tag** gives titles with a given tag another language; the first matching rule applies.
- **Series rescan** and **Movie rescan** show the latest result.

### Library: Series and Movies

Turning on Sonarr adds **Series** under **Library** in the sidebar, and Radarr adds **Movies**. If the server cannot be reached, the screen explains the error and links to **Settings → Integrations**.

- **Coverage (`X/Y`) in Series:** `Y` is the episodes with a video file in Sonarr; the others are hidden. `X` is how many have a non-forced subtitle in the target language, embedded or loose (`.srt`, `.ass`, `.ssa`, `.vtt`) next to the video.
- **Coverage in Movies:** **Covered** or **Missing**, plus **No file** or **File missing** when it applies, and tags for embedded and loose subtitles.
- **Bazarr language rules:** with **Enable Bazarr** on, coverage follows Bazarr. A subtitle counts for the target language when a Bazarr language equivalence says so (for example Portuguese → Portuguese (Brazil), in that direction only). A series or movie that Bazarr knows but has no language profile for shows **Not wanted** instead of a count, stays out of **Incomplete**, and can still be translated by hand. The profile does not choose the target language. BakaSub only reads these rules, never changes them in Bazarr, and reads them when the list loads and on **Refresh**. With Bazarr off, unreachable, or not knowing a title, the standard rule applies.
- **Forced subtitles do not count.** They only cover signs or brief foreign-language lines, so a title that still needs a full translation stays missing. BakaSub still shows the `forced` tag.
- **Filters:** search by title, sort by **Title**, **Added** or **Year**, change **Target language** to check another language, or turn on **Incomplete** to see only what is below 100% or missing. **Refresh** clears the cached counts and rechecks.
- **Translate selected:** open a series, select episodes one by one or by season and click **Translate selected**, or click **Translate** on one episode or a movie. **Translate** opens with the title, episodes and target language filled in. With one episode or one movie it opens **Translate a file** (the single-file wizard) on that video: on **Preset and context** when the video has exactly one translatable source (a track or a loose file), otherwise on the **track** step. With two or more episodes it opens batch mode.
- **Existing subtitle tags:** click an `embedded` or `loose` tag to translate from that subtitle. A loose file opens **Preset and context**; an embedded tag inspects the video first and preselects the matching track, or lets you pick one.

## Video tools

BakaSub looks for `mkvmerge`, `mkvextract` and `ffmpeg` in your `PATH` every time it starts. On Windows it also looks for the first two in `Program Files\MKVToolNix`, where the MKVToolNix installer puts them. For each one it uses, in this order:

1. the copy installed on your system, if it runs and is recent enough: mkvtoolnix 103.0 or later, ffmpeg 9.0.2 or later;
2. the copy BakaSub downloaded before;
3. nothing, until you choose **Install tools** and confirm the download.

ffmpeg is optional: only extracting subtitles from [MP4](#mp4-videos) needs it, and the app offers to download it there when you have none. You can also include it when you confirm the download of the other video tools. MKV videos only need mkvmerge and mkvextract.

If a tool BakaSub was using disappears, stops running or goes back to an old version, and there is no downloaded copy, a notice at the top of the window says which one and what happened, with the button to download it. The status bar shows "Video tools missing" while a tool is missing or fails; its link opens Settings → Advanced. Hover over the app version in the status bar to see the installed versions.

If you installed them in another folder, add it to your `PATH` so BakaSub can find them.

## The translation cache

Translated lines are saved locally, so reprocessing a file (or another file with the same lines) is nearly free. A cached line is reused only if the target language, model and glossary are the same. Short lines (three words or fewer) also take the previous line into account, so a "Yes." in two different scenes is not mixed up. Notes and TMDB context are not part of the key.

## Privacy: what leaves your computer

- **OpenRouter** receives the subtitle text to translate (with neighboring lines as context), your notes, the preset instructions and glossary, and TMDB synopsis if you chose to include it. Timestamps and formatting tags are not sent. Text removed by the [subtitle cleanup](#subtitle-cleanup) is not sent either, except that the name in a removed speaker label may still go along as who says the line. The provider's own policy applies; some models are moderated and may refuse certain lines (they stay untranslated and are reported).
- **TMDB** (only if you add a key) receives the title parsed from the file name, or the one you type in the search. For series it also receives the season and episode numbers, to load the episode synopsis.
- **OpenSubtitles** (only if you add a key, and only when you open its search) receives the title, season and episode parsed from the file name, a fingerprint of the video file (its size and a checksum of its first and last 64 KiB), and, if you signed in, your account credentials. The video itself is never uploaded.
- **Jellyfin** (only when **Enable Jellyfin** is turned on, and only to the **Server URL** you configured) receives your Jellyfin API key in the request header, requests for server info (**Test**) and library folder paths, and—after a job completes and writes files—the paths of the written subtitle or MKV files (mapped if you configured path mapping). While **Enable Jellyfin** is off, BakaSub never contacts Jellyfin. No subtitle text, video content, or user data goes to any third party.
- **Bazarr** (only when **Enable Bazarr** is turned on, and only to the **Server URL** you configured) receives your Bazarr API key in the request header, requests to verify the connection and whether embedded subtitles are enabled (**Test**), the list of series and movie folders in Bazarr so BakaSub can match written files to Bazarr titles, each title's language profile, the language equivalences (read-only, for Library coverage), and—after a job completes and writes matching files—a disk-scan request for the affected series or movie only. BakaSub never asks Bazarr to search for or download subtitles, and never contacts Bazarr while **Enable Bazarr** is off. No subtitle text, video content, or user data goes to any third party.
- **Sonarr and Radarr** (only when **Enable Sonarr** or **Enable Radarr** is turned on, and only to the **Server URL** you configured) receive your API key in the request header from BakaSub's backend—the key is stored encrypted, write-only, and never sent to the browser. BakaSub reads your series, episodes, movies, root folders, and tags, checks subtitle files on disk, proxies posters and backdrops through BakaSub's own backend cache (so API keys and third-party image CDN URLs are never exposed to the browser), and—after a job writes files in a matching folder—sends a rescan request for that affected series or movie only. While disabled, BakaSub never contacts Sonarr or Radarr. No subtitle text, video content, or user data goes to any third party.
- **GitHub** is contacted to read the download list of the video tools and to check for app updates. The tools are downloaded only if you confirm, from their publishers' sites in that list (mkvtoolnix.download, ffmpeg.martin-riedl.de, gyan.dev), and verified against the SHA-256 in it. Tools installed on your system are run as they are, with no checksum: BakaSub only checks their version.
- There is no telemetry. Logs stay on your machine; the exported log file hides your API key and replaces your home folder with `~`.

## Where files are stored

Settings, cache, logs and downloaded tools live in your user data folder (Linux: `~/.config/bakasub`, Windows: `%APPDATA%\bakasub`). Uninstalling or updating the app does not delete it. Settings → About shows the exact path. Development versions use a separate `bakasub-dev` folder (see [`development.md`](./development.md#dev-data-folder)). Output files are saved next to the source video or subtitle.

In the Docker version, data lives in `/data`, the folders mounted into the container are the ones you pick files from (under the same path), and a read-only dashboard key (`bsk_…`) can be generated in Settings → Keys. See [`docker.md`](./docker.md) and [`api.md`](./api.md).

## Troubleshooting

| Symptom                                                            | What to do                                                                                                                        |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| "Video tools missing"                                              | Choose **Install tools** in Settings → Advanced, or install mkvtoolnix 103.0 or later on your system and check again.             |
| "Extracting subtitles from MP4 takes ffmpeg, which was not found." | Choose **Download ffmpeg** in the job, or install ffmpeg 9.0.2 or later on your system, then retry.                               |
| Invalid key / no credits                                           | Check the key in Settings → Keys; add credits at OpenRouter.                                                                      |
| Daily limit reached on a free model                                | Free models have a daily quota (resets 00:00 UTC). Use another model or wait.                                                     |
| Many lines untranslated                                            | Try a model with reliable JSON output; the lines already translated stay in the cache, so retrying only pays for what is missing. |
| Wrong characters (`Ã©`, `?`)                                       | The file encoding was probably misdetected. Re-save it as UTF-8 and try again.                                                    |
| Job is "interrupted"                                               | The app closed while it ran. Open the job and retry; it resumes from the step that stopped.                                       |
| Linux: `chrome-sandbox` error                                      | Only for the .tar.gz version. Use the AppImage, or run with `--no-sandbox`.                                                       |
| Windows: SmartScreen warning                                       | The installer is not code-signed. Choose "More info" → "Run anyway" after checking `SHA256SUMS.txt`.                              |
| Auto-update does nothing on Linux                                  | Updates only work when running the AppImage.                                                                                      |

Still stuck? See [`reporting-issues.md`](./reporting-issues.md).
