# External subtitle sources

Some videos have no subtitle track that can be translated: they have none, or only image-based ones. For those, the single-file Translate wizard accepts a subtitle from outside the video, either a file from disk or a download from [OpenSubtitles](https://www.opensubtitles.com/). The same option appears under the track list when the video does have tracks.

Batch mode uses only loose subtitles from the video's folder (see [Loose subtitles in a batch](#loose-subtitles-in-a-batch)), never a download or a file picked from elsewhere. Items with neither a usable track nor such a file are still skipped (`no-subtitle-track` / `no-supported-track`).

## How the subtitle reaches the job

OpenSubtitles never runs inside a job. The wizard searches and downloads, and the download ends as a local file. The job receives a path to a subtitle file and nothing else.

```
Track step ─┬─ track of the video ──────────► pipeline { trackId }
            ├─ file from disk ──────────────► pipeline { subtitle: { path } }
            └─ OpenSubtitles: search → download → userData/cache/opensubtitles/<fileId>.srt
                                              └► pipeline { subtitle: { path, language } }
```

Because of this, a job works offline and a retry never spends download quota. The LLM is still the only network call a job makes.

## The pipeline with an external subtitle

A `pipeline` request takes exactly one of `trackId` and `subtitle: { path, language? }`. Sending both or neither is `INVALID_INPUT`. `resolveJobSpec` checks this; the Zod union does not. The path goes through `validateInputFile`, like every path from the renderer: absolute, a real file, a subtitle extension, at most 50 MB.

The frozen spec stores `externalSubtitle: { path, size, format, includeInMux }` and no `trackId`.

| Step                     | With an external subtitle                                                                               |
| ------------------------ | ------------------------------------------------------------------------------------------------------- |
| `probe`                  | Still runs. It validates the container and lists the original subtitle tracks for the mux.              |
| `extract`                | Left out of the plan by `planFor`.                                                                      |
| `preflight`, `translate` | `translationInput` reads `externalSubtitle.path` directly, as the `translate` kind reads its source.    |
| `write`                  | Unchanged. The output name comes from the video and the target language.                                |
| `mux`                    | Adds the translated track as usual. With `includeInMux` it also adds the external subtitle (see below). |

The source language is the request's `sourceLang`. Without it, the job uses `subtitle.language`, which a download always has. Without that, it uses the language tag in the file name (`ep01.en.srt`).

`options.includeSourceSubtitle` adds the external subtitle to the MKV. It is off by default and shows in the Output step as "Also add the original subtitle to the video". It needs an MKV to be written, so `outputMode: 'subtitle'` turns it off. The track goes after the translated one and is never the default. It is tagged with the source language, or `und` and the name `Original` when the language is unknown. `mkvmerge` receives the file as is, like the subtitles of a `mux` job.

The job does not copy the subtitle into its work directory. If the file is moved or deleted before the job runs, the job fails when it tries to read it. The cache cleanup never deletes a file a job can still read (see [Cache cleanup](#cache-cleanup)).

## Choosing the source

One rule picks the source among the embedded text tracks and the loose subtitles of a video: `rankSubtitleSources` / `pickSubtitleSource` in `src/shared/subtitle-source.ts`. The single-file wizard (`pickSource` / `pickTrack` in `lib/tracks.ts`) and the batch plan (`selectTranslationSource` in `batch/track-selection.ts`) both call it, so the same video gets the same source in both.

The first criterion that tells two sources apart decides:

1. **Language.** The position of the language in Settings → Translation → "Translate from" (`en-US` matches `en`). A language that is unknown or not in the list comes after every preferred one.
2. **Full before forced.**
3. **Format and content.** ASS/SSA before SRT/VTT, then dialogue before signs and songs (an embedded track named like `sign`, `song`, `karaoke` or `lyric`).
4. **Tie between embedded and loose.** When language, forced flag and format are the same, **the embedded track wins**. It is the source the release came with and does not depend on a file that may have been downloaded separately. The loose file stays in the list as an alternative.
5. **Remaining ties**, always the same answer: more events (between embedded tracks only, because a file does not report a count), a file that is not SDH, and finally the lowest track id or the path in alphabetical order.

An earlier BakaSub output is never a source. It is a loose file named `<base>.<target>.<ext>` or with the `.bakasub.` tag, or an embedded track named `<Language> (BakaSub)`. The ranking lists it after every other source, and the automatic pick skips it even when nothing else is left.

A video whose only text sources are loose files is not skipped in a batch: the `pipeline` plan item has `selected: []` and `subtitle: { path, language? }`, which `batches:create` accepts as is. Without any usable source the item keeps `no-subtitle-track` (no tracks at all) or `no-supported-track` (tracks, but only image-based ones or earlier outputs). `BatchPlanRequest.targetLang` is optional and lets the plan recognize the file the app writes for that language as an earlier output.

## OpenSubtitles (`src/main/subtitle-sources/`)

| File                               | Role                                                                                              |
| ---------------------------------- | ------------------------------------------------------------------------------------------------- |
| `opensubtitles-client.ts`          | Stateless client of the REST API (`https://api.opensubtitles.com/api/v1`), with injected `fetch`. |
| `opensubtitles-session.ts`         | Optional user session. Keeps the token in memory and logs in again once if it is rejected.        |
| `movie-hash.ts`                    | OSDb hash of the video file.                                                                      |
| `subtitle-source.service.ts`       | Search, download, validation, cache and cache cleanup.                                            |
| `shared-flight.ts`                 | One task per key shared by concurrent callers, each with its own `AbortSignal`.                   |
| `create-subtitle-source-module.ts` | Composition root (vault, cache dir, `User-Agent`).                                                |

### Credentials

The API key is required. It is the user's own consumer key, stored as `opensubtitles.apiKey` in the `SecretVault` and sent as `Api-Key`. The app ships no key.

Before saving a key, the client checks it with a search for a random query that is never repeated. A fixed query would not work: the API's CDN caches `/subtitles` responses for 24 hours and ignores the key, so a query seen before answers 200 to any key. A bad key is refused with 403 only when the request reaches the origin.

The account is optional and raises the daily download quota. It is stored as `opensubtitles.login`, a JSON `{ username, password }` in the vault, and saved only after OpenSubtitles accepts the login. The password has to be kept because the session token lasts about a day. The token itself is never written to disk. The API takes the user name, and an email is refused.

Logging out (or clearing the API key) cannot be undone by a login still in flight. The session keeps a generation counter that every `login()` and `logout()` increments, and drops its token and pending re-login at the same time. A login that finishes in another generation discards its result:

- a background re-login returns no token, so the call that waited on it runs anonymously and nothing is kept;
- an explicit login neither stores the credentials nor keeps the token, and fails with `CANCELLED` instead of reporting success. A newer login supersedes an older one the same way.

Vault writes go through one queue, so the `delete` of a logout always runs after a `set` already under way, and a `set` queued after a logout is skipped. A logout does not cancel the request to `/login` itself.

The background re-login is one `SharedFlight` per generation. Every call waiting on it waits with its own `AbortSignal`: aborting one call rejects only that call with `CANCELLED`. The `/login` request gets a signal of its own, aborted only when every waiting call gave up.

`session.run(call, { signal, optionalAuth })`. Without `optionalAuth`, a failed `/login` fails the call (download: it spends the account's quota, so it never silently falls back to the anonymous one). With it (search), a failed `/login` of the saved account lets the call run anonymously and hands the error to the callback. `CANCELLED`, `OPENSUBTITLES_KEY_MISSING` and errors that are not an `AppError` never fall back: an anonymous call would fail the same way, or the error is a bug. The same applies when a token is rejected mid-call and the re-login fails.

With vault protection `none` (no OS keyring, see [database](./database.md)), Settings → Keys shows one warning for the API key and the password while a key is saved, signed in or not. The renderer reads the protection from `settings:api-key-status`: it belongs to the vault, not to one secret. Nothing is blocked.

The API key, the password and every token are given to the log redactor before the first request that carries them.

Every request sends `User-Agent: BakaSub v<version>`, which the API requires. It contains no user data.

### Search

`subtitles:search` takes the video path, the languages, and optionally `query`, `season` and `episode`. It sends two requests in parallel:

1. One by movie hash, which is the file size plus a 64-bit sum of the first and last 64 KiB. A result the API confirms for that hash was made for this exact release, so its timing matches.
2. One by title. It uses the user's query when there is one. Otherwise it uses the title, season and episode parsed from the file name (`src/shared/release-name.ts`).

The service merges the results by file id. A result counts as a hash match ("Made for this file") only when its `moviehash_match` is `true`; coming from the hash search is not enough, and an item with the field `false` or absent gets neither the badge nor the ranking boost. Title searches omit the field. The service orders the results by hash match, then human over machine translation, then trusted uploader, then download count. The response includes what was searched, so the form can show it and the user can refine it. The form does not depend on that response: the renderer runs the same parser on the video path, so title, season and episode are filled while the search is running and stay there if it fails. Pressing Search again with unchanged fields retries a failed search.

The two requests are independent (`Promise.allSettled`): a transient error in one keeps the other's results, and is logged. The search fails only when the title search failed and the hash search returned nothing, with the title search's error; a cancelled search fails with `CANCELLED`. The caller's `AbortSignal` reaches both the session and the client.

The account is optional for a search. If the saved account cannot log in (password changed, `/login` down), the search runs anonymously and the response carries `accountError`, the code of the `/login` failure: `OPENSUBTITLES_AUTH` means the user name or password was refused and the user has to log in again; any other code is transient. The failure is not hidden: it is logged and returned on every search until the login works.

Query parameters are sent lower-cased and sorted, because the API redirects otherwise. Searching spends no download quota. A file smaller than 64 KiB has no hash and is searched by title only.

### Sync warnings

The search dialog says that timing may be off before a download spends quota. The warnings are information only: none disables or delays a download.

| Warning                                         | Shown when                                                                                                     |
| ----------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| "Sync is not confirmed", above the list         | There are results and none is a hash match.                                                                    |
| Note about unmarked results, above the list     | Some result is a hash match. It covers the others, including those with no frame rate.                         |
| Both frame rates, on a result without the badge | The video and the result have a frame rate and they differ by more than 0.01 (`23.976` and `23.98` are equal). |

A hash match never gets the frame rate warning: it was made for this very file, and its listed rate does not outweigh that. No result gets a per-row "unconfirmed" label.

The video's frame rate is `MediaProbe.fps`: `1e9 / default_duration` (nanoseconds per frame) of the first video track in `mkvmerge -J`. It is absent when that property is missing or not a positive number, which is always the case for MP4. The result's frame rate is the API's `fps`, where `0` means unknown. The service drops it. The rule is `frameRatesDiffer` (`src/renderer/src/lib/frame-rate.ts`); with no frame rate on either side there is no frame rate warning. The dialog reads the probe through the same cached query as the track step.

Equal frame rates prove nothing: another cut or opening also shifts the timing. The hash match is the only reliable signal, so no text promises sync because the rates agree. `fps` is filled in most results but missing for some titles.

### Download

`subtitles:download` takes a file id and does this:

Concurrent downloads of the same file id share one run (`SharedFlight`, keyed by file id): two clicks make a single `POST /download`, so quota is spent once, and both get the same answer. Each caller can give up with its own signal; the download is aborted only when every caller gave up.

1. If `cache/opensubtitles/<fileId>.srt` exists and still parses, it returns that file and sets its modification time to now (the cache cleanup counts age from the last use). No request is made and no quota is spent.
2. It asks the API for a temporary link, always converted to SRT.
3. It fetches the link only if it is HTTPS on `opensubtitles.com` or `opensubtitles.org`, or one of their subdomains, with no credentials in the URL. Redirects are followed by hand (`redirect: 'manual'`): each `Location`, relative ones resolved against the current URL, must pass the same rule before it is requested. At most 3 redirects are followed. This relies on Node's `fetch`, which returns the 3xx response with its `Location`; switching to Electron's `net.fetch` changes that behaviour. A 30 s deadline covers the whole chain, body included, and the 50 MB cap applies while the body streams in.
4. It writes the body to `<fileId>.srt.<uuid>.partial` and parses it with the SRT parser. The file is renamed into the cache only if it parses. The random suffix keeps an older download still writing (one that every caller abandoned) from sharing the temporary file with the current one.

The local file name is built from the id. The remote file name never reaches the file system.

### Cache cleanup

`SubtitleSourceService.pruneCache(inUse)` runs in the periodic maintenance ([jobs](./jobs.md)), only while no job runs. `inUse` is `JobManager.inputsInUse()`: the real paths of every input (`source`, `externalSubtitle.path`, mux `subtitles[].path`) of jobs that can still run, retries included (`queued`, `running`, `awaiting-confirmation`, `failed`, `cancelled`, `interrupted`). In the cache folder it:

1. never touches a file in `inUse`, a `<fileId>.srt` whose download is in flight, or a name it did not create;
2. deletes `.partial` files older than 1 hour (left by a process that died mid-write);
3. deletes subtitles unused for more than 30 days (modification time, refreshed by every cache hit);
4. above 200 files (protected ones included in the count), deletes the least recently used unprotected ones until the count fits.

A job created from an old cached file between the moment `inUse` is read and the delete would lose its input. The window is small: the wizard's download refreshes the file's time, so a file just picked is never the oldest.

### Errors

| Code                        | When                                                                                                                                                                                  |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `OPENSUBTITLES_KEY_MISSING` | The vault has no API key. No request is made.                                                                                                                                         |
| `OPENSUBTITLES_AUTH`        | 401 or 403, after one re-login. Also 400 on `/login`, for a wrong user name or password.                                                                                              |
| `OPENSUBTITLES_QUOTA`       | 406 on `/download`. The daily download quota is used up.                                                                                                                              |
| `OPENSUBTITLES_UNAVAILABLE` | 5xx from the API (`/login` included) or from the download link. The service is down.                                                                                                  |
| `NETWORK`                   | No response, 429 or any other unhandled status, an unexpected response shape, a download link or redirect on another domain, a redirect without `Location`, or more than 3 redirects. |
| `INVALID_SUBTITLE`          | The downloaded file is empty, too large or does not parse.                                                                                                                            |

## Loose subtitles in a batch

`media:probe` returns `looseSubtitles` next to `subtitles`: the `.srt`, `.ass`, `.ssa` and `.vtt` files in the video's folder whose name starts with the video's name (`LooseSubtitleInfo`: `path`, `format`, `language`, `forced`, `sdh`, `bakasubOutput`). The folder is listed flat and in natural name order. An unreadable folder, or, on the server, one outside the media roots, gives an empty list and a log line; the probe itself does not fail. `targetLang` in the request marks the file the app writes for that language (`<base>.<target>.<ext>`) as `bakasubOutput`, like any `.bakasub.` file: an earlier output is never a source. `media:probe` fills the field. A `pipeline` batch plan lists the same files in `looseSubtitles` of each item, and applies the ranking below.

A `pipeline` batch item takes the same `subtitle: { path, language? }` as `jobs:create`, instead of `trackIds`:

| Item                                     | Result                                                                  |
| ---------------------------------------- | ----------------------------------------------------------------------- |
| `{ path, trackIds: [3] }`                | Job with `trackId`, as before.                                          |
| `{ path, subtitle: { path, language? }}` | Job with `externalSubtitle` in its frozen spec, with no `extract` step. |
| Both, or `subtitle` in another kind      | `INVALID_INPUT`, and the batch is not created.                          |

A batch is created whole or not at all, and the first bad item (in order) is reported as `INVALID_INPUT` with `item N: subtitle: <reason>`. The subtitle must be in the same folder as its video, compared after resolving the folders, so a loose file that is itself a symlink is accepted. `<reason>` is `relative`, `not-found`, `outside-video-folder`, or one of the file checks of `validateInputFile` (`extension`, `not-a-file`, `too-large`, `unreadable`). On the server, `path-policy` also requires the file to be inside the media roots (`422 INVALID_PATH`, `outside-roots`).

`options.includeSourceSubtitle` applies to every item with a loose subtitle, and only to them: it adds that subtitle to the MKV, as in the single-file wizard, and is ignored when `outputMode` is `subtitle`. Items with `trackIds` ignore it.

## Known limits

BakaSub does not adjust timing. A result without a hash match may be out of sync with the video, and the UI warns about it (see [Sync warnings](#sync-warnings)). The warnings are in the search dialog and, for the download the user picked, in the cost review: `syncRisk` travels in `jobs:create` (`subtitle.syncRisk`, frozen in the spec, absent for a hash match) and the review shows the same text. A subtitle from disk, the track summary and batch mode show none.

OpenSubtitles is not available in batch mode (download quota); a batch item takes a loose subtitle from the video's folder instead.

The automated tests use a fake `fetch`, and nothing in CI talks to the service. If OpenSubtitles changes its API, the app reports `NETWORK` for the unexpected response. The contract the client relies on:

- headers, parameter ordering and response fields;
- 403 for a bad key, 401 for a bad login, 400 for an email used as user name;
- re-login after a rejected token;
- download with the API key only, limited to 5 a day, or 20 a day with a free account;
- download link on `www.opensubtitles.com`.
