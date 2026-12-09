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

1. **File**, and for a video the **track**. Image-based tracks (PGS, VobSub, DVB) and unsupported formats are listed but disabled, with the reason. When the video has a single track that can be translated, it is chosen for you and the step is skipped: the summary shows it (for example "English · ASS · Change") and **Change** opens the step again. With two or more, the step opens with one preselected from the languages you translate from (Settings → Translation). If the video has **no subtitle that can be translated**, bring one in right there: choose a subtitle file you already have, or **search OpenSubtitles** (see below). The same two options are available, as "Use another subtitle", when the video does have tracks.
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

Pick a folder (optionally including subfolders) or several files. The app scans them, picks tracks automatically from your preferred languages and groups files into **titles** (movie or series), each with its own TMDB context, preset and settings. When all the files are one title, the **Files** step says so ("1 title recognized: …", with **Change** to pick another) and the **Titles** step is skipped; **Preset and context** is then the same form as for a single file. Without a TMDB key, the **Titles** step offers to add one, like the single-file wizard; once it is saved, the files are recognized and regrouped by title. You review the plan, exclude files, change tracks, then create the batch. Creating a batch is all-or-nothing: if one item is invalid you are pointed to the file to fix or drop. Each file is saved next to its source, as in the single-file wizard. The [subtitle cleanup](#subtitle-cleanup) is one choice for the whole batch.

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

Select a row to see the job's progress, cost, outputs, warnings and untranslated lines in a panel on the right. Available actions depend on the state: confirm, cancel, retry (resumes from the step that failed), remove. Errors come with an action when possible (for example, no credits opens the OpenRouter credits page, missing tools offers to install them).

The status bar shows running jobs, jobs awaiting confirmation (a link to the Queue), the session cost and a countdown when the app waits on rate limits. It warns about missing video tools or API keys, with a link to fix them.

## Presets and glossary

Four built-in presets (**Movie, Series, Anime, Documentary**) are read-only: they show a summary, and **Duplicate to edit** makes your own copy. A custom preset has:

- a name and media type, a **fidelity** (Faithful, Balanced or Free; the exact number is under Advanced) and style instructions. Write the style instructions in English whatever the target language;
- a **glossary**: source term, optional translation and optional rule, sent to the AI as rules it must follow. Useful to keep honorifics (`-san`, `-sensei`), names and jargon. After a translation, the result lists recurring terms that were translated in different ways, so you can save the translation you choose to the preset;
- **Export** on each preset, and **Import**, as JSON (with rename or skip when a name is taken).

Changes you have not saved stay in the editor when you open another preset or another screen, and a dot marks that preset in the list. **Save preset** keeps them; **Discard changes** goes back to the saved version. Closing the app drops them.

A preset in use by a queued or running job cannot be deleted.

## Recommended models

**Recommended for subtitles** lists three models. They were picked by translating the same episode, from English to Brazilian Portuguese, with each candidate in BakaSub itself:

| Model                                                          | Cost    | Time | Gender agreement | Strength     |
| -------------------------------------------------------------- | ------- | ---- | ---------------- | ------------ |
| DeepSeek V4.1 Flash 1017 (`deepseek/deepseek-v4.1-flash-1017`) | $0.0031 | 26 s | 20/20            | cheapest     |
| GPT-5.6 Luna (`openai/gpt-5.6-luna`)                           | $0.0126 | 18 s | 20/20            | best reading |
| Gemini 3.1 Flash Lite (`google/gemini-3.1-flash-lite`)         | $0.0188 | 14 s | 19/20            | fastest      |

None of the three left a line in English, added or lost a tag, or put a line out of place.

How it was tested (December 2026):

- A 24-minute anime episode: an ASS file with signs and karaoke and no speaker names, so the model has to work out who is talking from the dialogue. 466 lines were sent to the AI.
- **Series** preset, translation cache skipped, one model at a time.
- **Cost** is what OpenRouter charged at that day's prices; **Time** is from confirming to done.
- **Gender agreement**: 20 lines whose Portuguese depends on who speaks or who is spoken about ("Thank you!" from a woman is "Obrigada!"), chosen before any translation existed.

Tested and left out:

| Model                            | Why                                                                                                     |
| -------------------------------- | ------------------------------------------------------------------------------------------------------- |
| DeepSeek V4 Flash                | 17/20 on gender agreement.                                                                              |
| DeepSeek V4 Flash Latest         | 9 lines out of place; 17/20.                                                                            |
| Qwen3.8 Flash                    | 30 lines out of place; 15/20.                                                                           |
| Tencent Hy3                      | 17 lines out of place; one line left in English; 17/20.                                                 |
| MiniMax M3.1 Flash               | 11 lines out of place; a Chinese character in one line; 11/20.                                          |
| NVIDIA Nemotron 3 Super          | 13 lines out of place; "Sire" and "missy" left in English; 12/20.                                       |
| Upstage Solar Mini 4.5 (preview) | 15 lines out of place; 11/20.                                                                           |
| Upstage Solar Pro 4              | "Sire" left in English; 16/20; charged above the estimated cost.                                        |
| Claude Haiku Latest              | "ma'am" left in English; 16/20; billed at Claude Haiku 4.5's price, about 10 times the estimate; 141 s. |

A line **out of place** shows the translation of the line before or after it. It reads well and is wrong, which is worse than a line left in English.

The list uses fixed model versions: a "Latest" model can switch to another model, and another price, without notice. This was one episode, and prices change; any model in the OpenRouter catalog still works.

## Settings

Five tabs on the desktop app. **Integrations** is a sixth tab that exists only in Docker/server mode.

- **General**: app language (system, English, Português do Brasil), **Artwork in the background** and system notifications. Artwork in the background (on by default) shows, dimmed, the artwork of a title in the queue behind screens that have none of their own (Presets, Models, Settings, Extract, Mux). One title is drawn each time BakaSub opens; with no artwork in the queue the background stays plain. Notifications appear only while BakaSub is in the background (never while its window is in front): a file is done, failed or waits for cost confirmation; a batch is done or waits for confirmation (one notification per batch); a new version is available. Each category can be turned off, or all of them at once. Clicking a notification brings the window back on that job, batch or the About panel.
- **Translation**: **Translate from** (the languages you expect in video tracks, in order: the first match is the source when a track is picked automatically) and **Translate into** (your target languages, with a default); default preset; the cost below which a translation starts without asking; and the translation cache: size on disk, number of lines, last used date. You can remove lines not used for a number of days, or remove everything. Removing is disabled while a job is running.
- **Keys**: OpenRouter, TMDB and OpenSubtitles (API key, plus an optional account sign-in for a bigger daily download limit). The OpenSubtitles API key and password are stored encrypted with your OS keyring when there is one; if there is none, once the API key is saved the app warns you that both are stored without OS protection. Signing in still works.
- **Integrations** (Docker/server mode): connect BakaSub to your media server, subtitle manager, or library manager (all off by default). Supports **Jellyfin** ([Jellyfin integration](#jellyfin-integration)), **Bazarr** ([Bazarr integration](#bazarr-integration)), **Sonarr**, and **Radarr** ([Sonarr and Radarr integration](#sonarr-and-radarr-integration)).
- **Advanced**: settings for every model (jobs at the same time, parallel requests per file, attempts and waits), then **Paid models** (simultaneous requests, requests per minute) and **Free models** (today's quota as a status line, tier, simultaneous requests, requests per minute). Values outside the recommended range show a warning but are allowed. Then detailed logs, and the video tools (where each tool comes from, with its path or downloaded by BakaSub, its version, installing what is missing and checking again; see [Video tools](#video-tools)). "Restore defaults" is at the top and resets only the Advanced values.
- **About**: version, platform, data folder, update panel (check, download, restart; every step is an explicit click), and the button that opens the logs.
  When a new version is found at startup, a dialog shows the version, date, size and release notes; "See details and update" opens this panel, "Later" hides it until the next start.

## Jellyfin integration

When **Enable Jellyfin** is turned on, BakaSub automatically notifies your Jellyfin server after each completed job that writes a subtitle or MKV file, so Jellyfin scans only the affected files right away instead of waiting for a scheduled scan. Available in Docker/server mode and turned off by default.

1. **Create an API key in Jellyfin.** Sign in to Jellyfin with an administrator account, open **Dashboard → API Keys** (under **Advanced**), click **+**, give the key a name such as `BakaSub`, and copy the generated token.
2. **Turn it on and test.** Open **Settings → Integrations → Jellyfin**, turn on **Enable Jellyfin**, fill in **Server URL** (`http://` or `https://`, without a username or password in the URL—for example `http://localhost:8096` on the same machine, or `http://jellyfin:8096` when both run on the same Docker Compose network), and paste the key into **API key**. Click **Test** to verify the connection—once the test passes, click **Save** at the bottom of the form to store your settings. The key is write-only: once saved, BakaSub shows **Key saved** with **Replace key** and **Remove key**, and never displays the key again. When connected, BakaSub displays the server name and Jellyfin version and lists your **Jellyfin libraries** below.
3. **Configure path mapping (only when paths differ).** Leave **Path mapping** empty if BakaSub and Jellyfin see the exact same file paths (for instance, both running directly on the same host, or two Docker containers mounting the same host folder at the same path). Add mappings when both programs read the same media folder under different paths—for example, BakaSub mounts your media at `/media/anime` while the Jellyfin container mounts the same host folder at `/data/anime` (add `/media/anime` → `/data/anime`). See [`docker.md`](./docker.md#jellyfin-with-different-volume-paths) for a full Compose example.

   Use the side-by-side box (**In BakaSub** vs. **Jellyfin libraries**) to compare the folders each side sees, click **Add mapping**, enter the matching prefixes, and click **Save**. When multiple jobs finish close together, BakaSub groups their written paths into a single notification.

4. **Library refresh and status.** The **Library refresh** section shows the result of the latest automatic post-job update (time and number of files sent, or why it failed if Jellyfin was unreachable). If Jellyfin is offline when a job ends, the job itself still finishes normally, the failure is logged and shown here, and BakaSub does not retry in the background. Click **Refresh libraries** to ask Jellyfin to run a full scan of all libraries immediately—useful after changing path mappings, adding files outside BakaSub, or after an offline failure.

## Bazarr integration

When **Enable Bazarr** is turned on, BakaSub notifies Bazarr after each completed job that writes a subtitle or MKV file, asking Bazarr to scan only the affected series or movie on disk so it picks up the new subtitle right away instead of downloading another one. **BakaSub never asks Bazarr to search for or download subtitles.** Available in Docker/server mode, turned off by default, and does not require connecting Sonarr or Radarr separately.

1. **Copy your API key from Bazarr.** Open Bazarr, go to **Settings → General → Security**, and copy the **API Key**.
2. **Turn it on and test.** Open **Settings → Integrations → Bazarr**, turn on **Enable Bazarr**, fill in **Server URL** (`http://` or `https://`, without a username or password in the URL—for example `http://localhost:6767` on the same machine, or `http://bazarr:6767` when both run on the same Docker Compose network), and paste the key into **API key**. Click **Test** to verify the connection—once it passes (showing the connected Bazarr version), click **Save** at the bottom of the form. The key is write-only: once saved, BakaSub shows **Key saved** with **Replace key** and **Remove key**, and never displays the key again.
3. **Check “Use Embedded Subtitles” in Bazarr.** In Bazarr (**Settings → Subtitles → Use Embedded Subtitles**), if that option is turned off and your BakaSub output only embeds the subtitle inside the MKV (without saving a separate subtitle file beside the video), Bazarr cannot see the new embedded track and may download another subtitle on top. When BakaSub connects and detects that this setting is off, it shows **“Use Embedded Subtitles” is off in Bazarr** on the Bazarr screen. Either turn **Use Embedded Subtitles** on in Bazarr, or choose to write a subtitle file as well in BakaSub's **Output** step.
4. **Configure path mapping (only when paths differ).** Leave **Path mapping** empty if BakaSub and Bazarr reach the same folders through the exact same paths. Add mappings when both programs read the same media folder under different paths—for example, Bazarr mounts your media at `/data/anime` while BakaSub mounts the same host folder at `/media/anime` (add `/data/anime` → `/media/anime`). See [`docker.md`](./docker.md#bazarr-with-different-volume-paths) for a full Compose example.

   Unlike Jellyfin, Bazarr mappings translate from **In Bazarr** to **In BakaSub** so BakaSub can match Bazarr's series and movie paths against the files BakaSub writes. In Docker/server mode, BakaSub displays **Mounted server volumes** above the table so you can copy the exact BakaSub folder paths. Click **Add mapping**, fill in both prefixes, and click **Save**. When multiple jobs finish close together, BakaSub groups their affected titles into a single batch of scans. Files that do not match any series or movie in Bazarr are skipped.

5. **Disk scan status.** The **Disk scan** section shows the result of the latest automatic post-job scan (time and number of titles scanned, or why it failed if Bazarr was unreachable). If Bazarr is offline when a job ends, the job itself still finishes normally, the failure is logged and shown here, and BakaSub does not retry in the background.

## Sonarr and Radarr integration

Connect **Sonarr** (v3 or v4) and **Radarr** (v3 or newer) to browse your series and movies directly in BakaSub, see which episodes or movies are missing subtitles in your target language, send them to **Translate** with their details already filled in, and trigger an automatic rescan after each completed job. Older v2 APIs are not supported. Available in Docker/server mode and turned off by default.

1. **Copy your API key.** In Sonarr or Radarr, open **Settings → General → Security** and copy the **API Key**.
2. **Turn it on and test.** Open **Settings → Integrations → Sonarr** (or **Radarr**), turn on **Enable Sonarr** (or **Enable Radarr**), fill in **Server URL** (`http://` or `https://`, without a username or password in the URL—for example `http://localhost:8989` / `http://localhost:7878` on the same machine, or `http://sonarr:8989` / `http://radarr:7878` on the same Docker Compose network), and paste the key into **API key**. Click **Test** to verify the connection and load your root folders and tags, then click **Save** at the bottom of the form. The key is write-only: once saved, BakaSub shows **Key saved** with **Replace key** and **Remove key**, and never displays the key again.
3. **Configure path mapping (only when paths differ).** Leave **Path mapping** empty if BakaSub and Sonarr/Radarr reach the same folders through the exact same paths. Add mappings when both programs read the same host media folders under different paths, always in the direction **In Sonarr → In BakaSub** or **In Radarr → In BakaSub**—for example, when Sonarr mounts your shows at `/data/tv` and Radarr mounts your movies at `/data/movies` while BakaSub mounts the same host folders at `/media/tv` and `/media/movies` (add `/data/tv` → `/media/tv` in Sonarr and `/data/movies` → `/media/movies` in Radarr). See [`docker.md`](./docker.md#sonarr-radarr-and-jellyfin-with-different-volume-paths) for a full Compose example.

   In Docker/server mode, BakaSub displays **Mounted server volumes** beside **Sonarr root folders** / **Radarr root folders** so you can copy the exact prefixes. Click **Add mapping**, enter both prefixes, and click **Save**.

4. **Set target languages (optional).** Under **Target languages**, **Default target language** lets you choose a favorite language for that service or keep **BakaSub default** (your default target language in **Settings → Translation**). Turn on **Override by tag** to assign a different favorite target language to titles carrying a specific Sonarr or Radarr tag (the first matching rule applies).
5. **Post-job rescan.** When a job finishes and writes subtitle or MKV files inside a Sonarr or Radarr folder, BakaSub automatically requests a rescan for that affected series or movie only. **Series rescan** (or **Movie rescan**) shows the latest result. If Sonarr or Radarr is offline when a job ends, the job finishes normally and BakaSub does not retry in the background.

### Library: Series and Movies

Library exists only in Docker/server mode. Turning on Sonarr adds **Series** under **Library** in the sidebar; turning on Radarr adds **Movies**. If the server cannot be reached, the screen explains the error and links to **Settings → Integrations**.

- **Coverage (`X/Y`) in Series:** `Y` is the number of episodes that have a video file recorded in Sonarr (episodes without a file are excluded from the count and hidden in the series view). `X` is how many of those episodes already have at least one non-forced subtitle in the target language—either embedded inside the video or saved as a loose subtitle file (`.srt`, `.ass`, `.ssa`, `.vtt`) next to it, including subtitles created by BakaSub. In **Movies**, coverage shows **Covered** or **Missing** (plus **No file** or **File missing** when applicable) alongside tags for embedded and loose subtitles.
- **Why `forced` subtitles do not count:** forced tracks only translate signs, on-screen text, or brief foreign-language lines rather than the full dialogue. BakaSub displays `forced` tags so you know they exist, but excludes them from coverage so episodes and movies that still need a full translation stay marked as missing.
- **Search, target-language preview, and the `Incomplete` filter:** use the search box to filter by title, sort by **Title**, **Added**, or **Year**, switch **Target language** to check coverage in another favorite language, or turn on **Incomplete** to show only series below 100% coverage and movies missing a full target-language subtitle. Click **Refresh** to clear the cached counts and recheck your library.
- **Translating from Series or Movies:**
  - Open a series to view its collapsible seasons and episodes with files. Select episodes individually or by season and click **Translate selected**, or click **Translate** on a single episode, to open **Translate** with the series, episode numbers, and target language already filled in.
  - Open a movie and click **Translate** to open **Translate** with the movie and target language prefilled.
  - Click any existing subtitle tag (`embedded` or `loose`) on an episode or movie to translate from that subtitle: clicking a loose subtitle file opens **Translate** directly on **Preset and context**, while clicking an embedded tag inspects that video file first and preselects the matching track (or lets you pick one if multiple tracks match).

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
- **Bazarr** (only when **Enable Bazarr** is turned on, and only to the **Server URL** you configured) receives your Bazarr API key in the request header, requests to verify the connection and whether embedded subtitles are enabled (**Test**), the list of series and movie folders in Bazarr so BakaSub can match written files to Bazarr titles, and—after a job completes and writes matching files—a disk-scan request for the affected series or movie only. BakaSub never asks Bazarr to search for or download subtitles, and never contacts Bazarr while **Enable Bazarr** is off. No subtitle text, video content, or user data goes to any third party.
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
