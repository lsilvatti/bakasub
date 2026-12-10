# Media server integrations

Shared integration layer (`src/main/integrations/` and `src/main/operations/integrations.operations.ts`) for connecting BakaSub to external media servers, subtitle managers, and `*arr` library managers (**Jellyfin**, **Bazarr**, **Sonarr**, and **Radarr**), structured around common configuration, vault storage, HTTP execution, path-prefix mapping, and post-job coalescing primitives.

## Desktop feature flag

Media-server integrations (Jellyfin, Bazarr, Sonarr, Radarr, **Settings → Integrations**, and the **Library** views) are always enabled in Docker/server mode (`src/server/boot.ts`), and **disabled by default on Desktop** (`src/main/index.ts`).

- **Environment variable:** `resolveDesktopIntegrationsEnabled` (`src/main/config/desktop-integrations.ts`) reads `BAKASUB_ENABLE_INTEGRATIONS` (`1`, `true`, `yes`, `on` to enable; any other value or unset keeps them disabled).
- **Backend gating (`integrationsEnabled: false`):**
  - `createAppCore` skips `sonarrLibrary.warmup()` / `radarrLibrary.warmup()`, `subscribeLibraryJobInvalidation`, and `subscribePostJobNotifiers` (existing vault secrets still register with `redactor`).
  - `src/main/index.ts` omits `core.arrArtwork` from `artworkProtocolHandler` so `bakasub-media://(sonarr|radarr)/...` returns `404`.
  - `createOperations` wraps `integrationOperations` and `libraryOperations` to reject with `AppError('INTEGRATIONS_DISABLED')` while keeping every `INVOKE_CHANNELS` entry registered.
- **Renderer gating:** `AppInfoService` exposes `integrationsEnabled` on `app:get-info` (`true` on server, flag-controlled on Desktop). `useIntegrationsEnabled` and `isIntegrationsFeatureEnabled` (`src/renderer/src/data/app.ts`) return `true` when `isWebApp()` is set or `AppInfo.integrationsEnabled` is `true`, hiding **Settings → Integrations** (and resolving `?tab=integrations` to `general`), hiding the **Library** sidebar group, redirecting `/series*` and `/movies*` routes to `/translate`, and skipping `integrations:attempt` / `library:coverage-updated` / wizard-entry subscriptions.

```
Settings / UI ──► integrations:set ──► IntegrationsService
                                           ├─► settings: integrations.<id> (enabled, url, pathMappings)
                                           └─► SecretVault: integrations.<id>.apiKey (write-only)

EventBus (jobs:progress)
  └─► subscribePostJobNotifiers
        ├─► PostJobNotifier (5 s debounce, 30 s max wait, in-memory dedupe)
        │     ├─► mapPath (BakaSub → Jellyfin) ──► JellyfinClient (POST /Library/Media/Updated)
        │     ├─► BazarrLibraryIndex (Bazarr → BakaSub) ──► BazarrClient (PATCH scan-disk only)
        │     ├─► resolveSonarrSeriesIds (Sonarr → BakaSub) ──► SonarrClient (POST RescanSeries)
        │     └─► resolveRadarrMovieIds (Radarr → BakaSub) ──► RadarrClient (POST RescanMovie)
        └─► in-memory IntegrationNotifyAttempt (integrations:last-attempt / integrations:attempt)
```

---

## Configuration and secret vault

`INTEGRATION_IDS` (`src/shared/ipc-contract.ts`) defines the supported integration identifiers: `'jellyfin' | 'bazarr' | 'sonarr' | 'radarr'`.

- **Config (`integration-schema.ts`, `settings-schema.ts`):** Each integration stores an `IntegrationConfig` JSON object under `integrations.<id>` in `settings`, defaulting to `{ enabled: false, url: '', pathMappings: [] }`.
  - `normalizeIntegrationUrl` accepts `''` (unconfigured) or `http://` / `https://` URLs up to 2048 characters, rejects embedded credentials (`user:pass@`), query strings, fragments, and control characters, and strips trailing slashes.
  - **Sonarr/Radarr target language & tag rules:** Sonarr and Radarr configs also accept optional `defaultTargetLang` (BCP-47 tag or `null` for BakaSub's global `translation.defaultTargetLang`), `tagTargetLangsEnabled` (`boolean`, off by default), and `tagTargetLangs` (`{ tagId, tagLabel?, targetLang }[]`, first matching tag wins). Both `IntegrationsService.set` and the UI restrict chosen target languages to `translation.targetLangs` (favorite target languages) and reject language/tag fields on Jellyfin and Bazarr.
- **API keys (`SecretVault`):** Stored under `integrations.<id>.apiKey` with AES-256-GCM envelope encryption (see [database.md](./database.md)). Keys are write-only: `IntegrationsService.get` and `list` return `IntegrationState` (`{ enabled, url, pathMappings, hasKey }`) and never send secret material over IPC or HTTP.
  - Passing `apiKey: string` to `integrations:set` registers the secret with `redactor` (`onSecret`) before writing to the vault.
  - Passing `apiKey: null` or calling `integrations:clear-key` deletes the secret from the vault without changing `enabled`, `url`, or `pathMappings`.
  - `IntegrationsService.getApiKey(id)` is restricted to Main/server callers (HTTP clients).

---

## Path-prefix mapping (`path-mapping.ts`)

Pure, zero-I/O prefix translator (`mapPath(path, mappings)`) shared across integrations when BakaSub and a media server access the same storage through different mount points or operating systems.

- **Validation (`normalizeMappingPath`, `inspectMappingPattern`):**
  - Accepts absolute paths up to 4096 characters in POSIX (`/…`), Windows drive (`D:\…`), or Windows UNC (`\\server\share\…`) format.
  - Supports `*` wildcards within path segments (up to 16 per pattern), while rejecting `**`, UNC root wildcards (`\\*\share` or `\\server\*`), and `to` patterns with more `*` wildcards than `from`.
  - Rejects relative paths, `..` traversal segments, empty values, and control characters.
  - Normalizes separators (`/` for POSIX, `\` for Windows) and strips trailing slashes while preserving roots (`/`, `D:\`, `\\server\share`).
- **Uniqueness (`mappingPrefixKey`):** `pathMappingsSchema` allows up to 100 rows per integration and rejects duplicate `from` prefixes. Comparison ignores separator style and trailing slashes, and folds case on Windows paths while staying case-sensitive on POSIX paths.
- **Matching (`mapPath`):** Picks the longest matching `from` prefix on segment boundaries (breaking ties by more exact wildcard-free segments, then more literal characters). Each `*` matches within one segment (case-insensitively on Windows, preserving original casing of captures) and substitutes left-to-right into any `*` in `to`, then appends the unmatched remainder. If `mappings` is empty or no prefix matches, `path` is returned unchanged.
- **Direction:** Each integration stores `{ from, to }` in its own config. Jellyfin maps **BakaSub → Jellyfin** before sending update notifications; Bazarr maps **Bazarr → BakaSub** so outputs written by BakaSub can be matched against Bazarr's library; Sonarr and Radarr map **Sonarr/Radarr → BakaSub** on returned `path` and `filePath` values so BakaSub can inspect local files, compute coverage, launch jobs, and match completed job outputs back to series or movie IDs.

---

## Jellyfin HTTP client (`jellyfin-client.ts`)

Shared by Electron Main and the headless server via `globalThis.fetch`.

- **Authentication & timeout:** Reads `IntegrationConfig` and the API key dynamically from `IntegrationsService`. Requests send `Accept: application/json` and `Authorization: MediaBrowser Token="<key>"`, with a 10 s timeout (`JELLYFIN_TIMEOUT_MS = 10_000`) via `AbortSignal.timeout` combined with any caller `AbortSignal`.
- **Network gating:** When `enabled` is `false`, explicit client methods throw `JellyfinError('DISABLED')` without opening a connection, and `notifyPathsUpdated` returns immediately as a no-op.
- **Endpoints:**
  - `testConnection()` → `GET /System/Info` → `{ serverName, version }`.
  - `listLibraryFolders()` → `GET /Library/VirtualFolders` → `{ name, locations[] }[]` (displayed in the UI beside BakaSub's local or mounted paths to help configure path mappings).
  - `notifyPathsUpdated(paths)` → `POST /Library/Media/Updated` with `{ Updates: [{ Path, UpdateType: 'Modified' }] }` for unique, non-empty, already-mapped paths.
  - `refreshAllLibraries()` → `POST /Library/Refresh` to trigger a full library scan.
- **Errors and redaction:** Network/HTTP errors map via `jellyfinAppErrorCode` to `AppErrorCode` (`JELLYFIN_DISABLED`, `JELLYFIN_UNCONFIGURED`, `JELLYFIN_AUTH` on 401/403 or invalid key characters, `JELLYFIN_TIMEOUT`, `JELLYFIN_UNREACHABLE`, `JELLYFIN_HTTP`). Error messages pass through `redactor` and strip the API key before logging to `logger.http.error`.

---

## Bazarr HTTP client (`bazarr-client.ts`) and ID discovery (`bazarr-library.ts`)

Shared by Electron Main and the headless server via `globalThis.fetch`, using the common `executeIntegrationRequest` helper (`integration-http.ts`).

- **Authentication & timeout:** Reads `IntegrationConfig` and the API key dynamically from `IntegrationsService`. Requests send `Accept: application/json` and `X-API-KEY: <key>`, with a 10 s timeout (`BAZARR_TIMEOUT_MS = 10_000`) via `AbortSignal.timeout` combined with any caller `AbortSignal`.
- **Network gating:** When `enabled` is `false`, explicit client methods throw `BazarrError('DISABLED')` without opening a connection, and post-job scanning is skipped.
- **Endpoints:**
  - `testConnection(overrides?)` → `GET /api/system/status` → `{ version }` (reads `data.bazarr_version`; supports unsaved `{ url?, apiKey? }` draft overrides).
  - `readEmbeddedSubsSetting(overrides?)` → `GET /api/system/settings` → reads `general.use_embedded_subs` and normalizes it to `'enabled' | 'disabled' | 'unknown'` (missing or unrecognized keys return `'unknown'` without throwing). Used to warn in the UI when Bazarr ignores embedded MKV subtitle tracks.
  - `readLanguageEquivalences()` → `GET /api/system/settings` → `general.language_equals` (**Settings → Languages → Mappings**, Bazarr 1.2.2 or newer) normalized to one-way BCP-47 `{ from, to }` pairs. A missing key (older Bazarr) returns `[]`.
  - `listLanguageProfiles()` → `GET /api/system/languages/profiles` → `{ id, name, languages }[]` (wanted languages as BCP-47, forced-only entries excluded; malformed profiles are skipped).
  - `listSeries()` → `GET /api/series` → `{ sonarrSeriesId, path, profileId }[]` (uses Bazarr's unpaginated `length=-1` default and filters out invalid IDs or empty paths; `profileId` is `null` when the series has no language profile).
  - `listMovies()` → `GET /api/movies` → `{ radarrId, path, profileId }[]` (same filtering).
  - `scanSeries(seriesId)` → `PATCH /api/series` with URL-encoded form body `seriesid=<id>&action=scan-disk`.
  - `scanMovie(radarrId)` → `PATCH /api/movies` with URL-encoded form body `radarrid=<id>&action=scan-disk`.
- **Read-only apart from the scan:** the equivalence, profile, series and movie calls are `GET`s. BakaSub never creates or edits a profile, an equivalence or any other Bazarr setting, and never chooses the translation target from a Bazarr profile.
- **Scan-only contract:** BakaSub **only** sends `action=scan-disk` for the affected series or movie. It never invokes `search-missing`, `search-wanted`, or any endpoint or action that searches for or downloads subtitles.
- **Errors and redaction:** Network/HTTP errors map via `bazarrAppErrorCode` to `AppErrorCode` (`BAZARR_DISABLED`, `BAZARR_UNCONFIGURED`, `BAZARR_AUTH` on 401/403 or invalid key characters, `BAZARR_TIMEOUT`, `BAZARR_UNREACHABLE`, `BAZARR_HTTP`). Error messages pass through `sanitizeIntegrationMessage` (`redactor` plus literal API-key replacement) before logging to `logger.http.error`.

### Path-based ID discovery (`bazarr-library.ts`)

Because BakaSub resolves Bazarr IDs directly from Bazarr's own `/api/series` and `/api/movies` responses, the Bazarr integration does not depend on Sonarr or Radarr being configured.

- **In-memory index (`BazarrLibraryIndex`):** Caches `{ url, data: { series, movies } }` in memory. The cache is invalidated when Bazarr configuration or key changes (`onIntegrationChanged`), when the configured `url` changes, or when a `scan-disk` request returns HTTP `404`.
- **Matching (`resolveBazarrTargets`):** Translates each Bazarr series/movie `path` into BakaSub's filesystem via `mapPath(path, config.pathMappings)` (**Bazarr → BakaSub**) and normalizes both sides with `inspectMappingPath`:
  - **Series:** matches outputs strictly inside the series folder (`isStrictlyInsideFolder`), preferring the deepest matching series folder prefix.
  - **Movies:** matches outputs in the same parent directory as the movie file (`isSameParentFolder`). If multiple movies share one directory, matches by exact file name, `<movieStem>.*` prefix, or identical stem before falling back to the first entry in that directory.
  - **Tie-breaking & dedupe:** If both a series and a movie match, the deeper folder wins (`movieDirDepth >= seriesSegments` selects the movie). Targets are deduplicated by `kind:id` (`series:<id>` or `movie:<id>`), and outputs outside Bazarr's libraries are ignored without error.
- **Single refresh on miss:** If any output path does not match the cached index, `resolvePaths` reloads `/api/series` and `/api/movies` at most once per resolution pass (`loadedFresh` guard) and merges any newly discovered targets.

---

## Sonarr and Radarr API v3 clients (`arr-client.ts`, `sonarr-client.ts`, `radarr-client.ts`)

Shared by Electron Main and the headless server via `globalThis.fetch`, built on the common `arr-client.ts` base (`executeIntegrationRequest` with `X-Api-Key` header and 10 s timeout) and `ArrMemoryCache` (5-minute in-memory TTL, no SQLite).

- **Network gating & secret redaction:** When `enabled` is `false`, any call clears the in-memory cache and throws `DISABLED` (`SONARR_DISABLED` / `RADARR_DISABLED`) without opening a connection. Error messages and logs pass through `sanitizeIntegrationMessage` and `Redactor` (including `X-Api-Key` header redaction).
- **Version check (`testConnection`):** `GET /api/v3/system/status` → `{ appName, version }`. Versions below v3 (either reported directly or detected via `/api/system/status` fallback after HTTP 404) are rejected with `UNSUPPORTED_VERSION` (`SONARR_UNSUPPORTED_VERSION` / `RADARR_UNSUPPORTED_VERSION`). Supports optional `{ url?, apiKey? }` draft overrides.
- **Root folders (`listRootFolders`):** `GET /api/v3/rootfolder` → `{ id, path, accessible, freeSpace }[]` (remote unmapped paths, supporting optional draft overrides).
- **Tags (`listTags`):** `GET /api/v3/tag` → `{ id, label }[]` sorted alphabetically by `label` (supporting optional draft overrides).
- **Sonarr (`sonarr-client.ts`):**
  - `listSeries()` → `GET /api/v3/series` → `SonarrSeries[]` (`id`, `title`, `year`, `tmdbId`, `tvdbId`, `imdbId`, mapped `path`, `audioLanguage`, `status`, `overview`, `added`, `tags[]`, `posterUrl`, `backdropUrl`). Note: Sonarr v4 exposes `tmdbId` on `SeriesResource` (`0` or absent on Sonarr v3 / unmapped entries normalizes to `null`).
  - `listEpisodes(seriesId)` → `GET /api/v3/episode?seriesId=<id>` → `SonarrEpisode[]` (`id`, `seriesId`, `episodeFileId`, `seasonNumber`, `episodeNumber`, `title`, `hasFile`, `airDate`, `overview`).
  - `listEpisodeFiles(seriesId)` → `GET /api/v3/episodefile?seriesId=<id>` → `SonarrEpisodeFile[]` (`id`, `seriesId`, `seasonNumber`, mapped `path`, normalized `embeddedSubtitles[]`, `audioLanguage`, with optional `subtitleStreams` `forced`/`sdh` metadata attached via `WeakMap`).
  - `rescanSeries(seriesId)` → `POST /api/v3/command` `{ name: 'RescanSeries', seriesId }`, then invalidates that series' cached episodes and episode files and notifies `onInvalidate(seriesId)` listeners.
- **Radarr (`radarr-client.ts`):**
  - `listMovies()` → `GET /api/v3/movie` → `RadarrMovie[]` (`id`, `title`, `year`, `tmdbId`, `imdbId`, `hasFile`, mapped `path` folder, mapped `filePath`, normalized `embeddedSubtitles[]` from `movieFile.mediaInfo.subtitles`/`subtitleStreams`, `audioLanguage`, `overview`, `added`, `tags[]`, `posterUrl`, `backdropUrl`).
  - `getMovie(movieId)` → `GET /api/v3/movie/{id}` → one `RadarrMovie` (or `null` on `404`). Bypasses the cache, then patches only that movie in the cached list (keeping the list TTL) and in the artwork index.
  - `rescanMovie(movieId)` → `POST /api/v3/command` `{ name: 'RescanMovie', movieId }`, then invalidates the cached movies list and notifies `onInvalidate(movieId)` listeners. The artwork index is kept, so `/artwork/radarr/...` keeps serving every movie after a rescan.
- **Per-item target language resolution (`resolveArrTargetLang`):** When evaluating coverage in `SonarrLibraryService` / `RadarrLibraryService` (unless overridden by an explicit filter `targetLang`), each series/movie resolves its target language in order: (1) if `tagTargetLangsEnabled` is on, the first rule in `tagTargetLangs` whose `tagId` matches the item's `tags[]`; (2) the integration's `defaultTargetLang`; (3) BakaSub's global `translation.defaultTargetLang`.
- **Proxied artwork (`arr-artwork.ts`):**
  - `listSeries()` and `listMovies()` extract only `poster` and `fanart` cover types into `bakasub-media://(sonarr|radarr)/<id>/(poster|fanart)` URLs (discarding third-party `remoteUrl` values and never exposing API keys).
  - `ArrArtworkService` validates `(service, id, kind)` against the in-memory `ArrKnownArtworkIndex` populated by `listSeries()` / `listMovies()` (unknown IDs, missing cover types, and disabled integrations return `404` with zero network calls).
  - Cache misses fetch `/api/v3/mediacover/<id>/<file>` with `X-Api-Key` via `executeIntegrationBinaryRequest`, preferring reduced variants (`poster-250`, `fanart-360`) before falling back to the base filename on `404`, and store images in the shared `cache/artwork/` LRU disk cache (`ArtworkCache.getOrFetch`, capped at 200 MB, `image/jpeg` / `image/png` / `image/webp` only, max 10 MiB). Desktop (`bakasub-media:`) and server (`/artwork/(sonarr|radarr)/<id>/(poster|fanart)`, protected by the authenticated session and `WEB_CSP` `img-src 'self' data:`) serve cached bytes with `Cache-Control: private, max-age=86400`.
- **Cache invalidation & path mapping:** Returned `path` / `filePath` values are translated **service → BakaSub** via `mapPath`. Cached entries expire after `ARR_CACHE_TTL_MS` (5 min) and invalidate automatically whenever `url` or `pathMappings` change (`arrConfigSignature`), when `integrations:set` / `integrations:clear-key` runs (`onIntegrationChanged`), or after a rescan.

---

## Subtitle discovery & coverage service (`arr-subtitles.ts`, `arr-library.ts`)

Computes existing embedded and external subtitles per episode/movie and evaluates target-language coverage (`translation.defaultTargetLang`, with optional UI language override) without running `ffprobe` or persisting to SQLite.

- **Subtitle discovery (`arr-subtitles.ts`):**
  - **Embedded (`source: 'embedded'`):** normalized BCP-47 languages from `mediaInfo.subtitles` (and `subtitleStreams` `forced`/`sdh` flags when provided).
  - **External (`source: 'external'`):** lists each unique mapped video directory once via `createDirScanner` (one `readdir` reused across all episodes sharing a folder) and matches `<base>.<lang>[.forced|.sdh].srt|.ass|.ssa|.vtt` (plus language-less `<base>[.forced|.sdh].ext`), returning the mapped local file `path`. The filename parser (`parseLooseSubtitleFilename`) lives in `media/loose-subtitles.ts`, shared with the track-selection discovery (`discoverLooseSubtitles`).
  - **Filesystem resilience:** missing mapped folders/files (`ENOENT`/`ENOTDIR` or file absent from listing) yield `fileMissing: true` without breaking the list; unreadable folders (`EACCES`/`EPERM`) log a warning and return empty external subtitles with a `folder-unreadable` warning rather than failing with HTTP 500.
- **Coverage rules (`isCoveredBySubtitles`):**
  - An episode/movie is covered when at least one non-forced subtitle (embedded or external, including BakaSub-generated tracks) matches the target language (`matchesTargetLanguage`: exact BCP-47 match, or primary subtag match when one tag omits region/script so `pt` from MKV `por` satisfies `pt-BR`). `forced` subtitles never count toward coverage.
  - **Series (`X/Y`):** `Y` counts episodes with `hasFile === true`; `X` counts how many of them are covered. Episodes without a file are excluded.
  - **Language names:** Sonarr/Radarr language names and loose-file tokens go through one name table (`media/language-names.ts`), so `Portuguese (Brazil)`, `Brazilian`, `Português (Brasil)` and `ptbr` all read as `pt-BR` (and `Portuguese (Portugal)` as `pt-PT`) in both `mediaInfo.subtitles`/`subtitleStreams` and file names such as `<base>.Brazilian.srt`. A name the table does not know stays unrecognized: an embedded track is dropped, a loose file is not listed.
- **Coverage follows Bazarr (only with the Bazarr integration on):** `getBazarrRules` (`BazarrLibraryIndex.rules`) hands the services Bazarr's language rules. Rules come from the index cache: they are read on the first list load, on **Refresh** (`refresh: true` on the list calls) and once they are older than 6 h (`BAZARR_RULES_TTL_MS`); never on a timer. Coverage is derived from them on every list read, so the 6 h subtitle cache holds only scanned subtitles and never goes stale on a rules change.
  - **Equivalences:** `matchesTargetLanguage(sub, target, equivalences)` / `isCoveredBySubtitles(..., equivalences)` accept Bazarr's one-way `from → to` pairs: a subtitle matching `from` counts for a target matching `to`, never the reverse and never chained. Forced subtitles still never count.
  - **Not wanted:** a work Bazarr knows but that has no language profile (or a profile with nothing BakaSub counts) answers `coverage.state = 'not_wanted'` for series (`{ state }` only, no `X/Y`, nothing queued in the background) and movies (with `fileMissing`, `subtitles`, `warnings` so it can still be translated by hand). It is not `pending`, so it is outside `pendingCount`, and the "Incomplete" filter only looks at `ready`. `SonarrSeriesDetail.notWanted` carries the same flag for the series detail (counts and `episodes[].covered` stay computed). The series rule applies to every episode: the profile belongs to the series. Items are matched to Bazarr by path (`BazarrRules.ruleFor`: the series folder, the movie file or its folder, through the Bazarr path mapping).
  - **Fallback:** Bazarr off, unreachable (401/403, timeout), without equivalences (Bazarr < 1.2.2) or not knowing the work: coverage works as without Bazarr (no equivalences, no `not_wanted`). Failures are logged; the list never fails because of Bazarr.
  - **Changes:** saving or clearing the Bazarr settings drops the index and emits `library:coverage-updated` (`invalidated: true`) for both services (`notifyRulesChanged`), so open lists refetch with the new rules.
- **Background calculation, throttling & 6 h cache (`SonarrLibraryService`, `RadarrLibraryService`):**
  - When enabled and configured, `warmup()` starts non-blocking background calculation on app boot and whenever library screens query the list.
  - Each item resolves its effective target language via `resolveArrTargetLang` (matching tag rules → integration `defaultTargetLang` → global `translation.defaultTargetLang`) unless an explicit `targetLang` filter is passed on the query.
  - `PrioritySemaphore` enforces at most **4 concurrent calls** (`ARR_MAX_CONCURRENT = 4`) per service across list, detail, and background requests, queuing `visibleIds` / `library:*-prioritize` at `high` priority ahead of background items (`normal`).
  - Discovered subtitle inventories are cached in memory for **6 hours** (`ARR_COVERAGE_TTL_MS = 21_600_000` ms). Items invalidate per-series/per-movie on completed jobs (`subscribeLibraryJobInvalidation`) and post-job rescans (`onRescanned` / `onInvalidate`), and clear completely on a list refresh (`listSeries`/`listMovies` with `refresh: true`) or config change. A movie detail refresh (`getMovieDetail({ refresh: true })`) refetches only that movie through `RadarrClient.getMovie` and drops only its coverage entry: the other movies keep their 6 h cache and the background warmup keeps running.
  - Pending items return `{ state: 'pending' }` and trigger `library:coverage-updated` events on `EventBus` as results arrive or invalidate.
  - **Renderer invalidation (`useLibraryEvents`, `data/library.ts`):** leading+trailing throttle of `COVERAGE_INVALIDATE_THROTTLE_MS` (1000 ms) per service, ids accumulated across the window. List queries refetch on every flush; a detail query (`series-detail` / `movie-detail`) refetches only when its id is in the accumulated `ids`, or on a global invalidation (`invalidated: true` with `ids: []`). Any `invalidated: true` event flushes at once.
  - **Fatal errors in the Sonarr coverage worker** (`isFatalArrError`: `UNAUTHORIZED` from a 401/403, `DISABLED`, `UNCONFIGURED`, `UNSUPPORTED_VERSION`): the first worker that hits one stops the loop, drops the queue, invalidates the client cache (`SonarrClient.invalidate()`, so the cached `listSeries()` is gone) and the service (`invalidateAll()`, which emits `library:coverage-updated` with `invalidated: true`). The error is then held for `ARR_FATAL_ERROR_HOLD_MS` (30 s, same config signature): `listSeries()` rethrows it instead of re-enqueueing the library, so the renderer's refetch shows the error panel with the Settings link. A `refresh: true` or any config change (`invalidateAll`) clears it. Radarr has no per-item HTTP in its worker (it scans local files), so it has no equivalent path.
  - **Renderer:** a `pending` row shows "Checking…" only while the response says `computing: true`; otherwise it shows "—" (tooltip "Not checked. Refresh to try again.") and the footer progress line is hidden (`LibraryPendingCell`, `library-list-view.tsx`).

---

## Post-job coalescer and last-attempt state (`post-job-notifier.ts`, `arr-rescan.ts`)

Generic batching layer serving all post-job notification targets (**Jellyfin**, **Bazarr**, **Sonarr**, and **Radarr**).

- **Target interface (`PostJobTarget<T>`):** Each integration supplies `{ id, isActive(), notify(items, signal) }`:
  - `createJellyfinPostJobNotifier`: checks `enabled && hasKey` in `isActive()`, re-reads config on flush, runs `mapPath(p, config.pathMappings)`, deduplicates mapped paths, and calls `jellyfin.notifyPathsUpdated`.
  - `createBazarrPostJobNotifier`: checks `enabled && hasKey` in `isActive()`, resolves deduplicated job output paths to Bazarr targets via `BazarrLibraryIndex.resolvePaths`, and calls `bazarr.scanSeries` or `bazarr.scanMovie` (`action=scan-disk` only) for each unique target. If no output matches a Bazarr library item, `notify` returns `0` without recording a scan attempt; if Bazarr returns `404` for a stale ID, the index is invalidated, remaining targets continue, and the `404` is recorded as a failed attempt.
  - `createSonarrPostJobNotifier` & `createRadarrPostJobNotifier`: check `enabled && hasKey` in `isActive()`, resolve deduplicated job output paths against the cached `SonarrClient.listSeries()` / `RadarrClient.listMovies()` lists (whose `path` folders are already mapped service → BakaSub) via `resolveSonarrSeriesIds` / `resolveRadarrMovieIds` (`arr-rescan.ts`), and trigger one `RescanSeries` (`sonarr.rescanSeries`) or `RescanMovie` (`radarr.rescanMovie`) per unique affected item—invalidating that item's cache (and clearing the full client cache on `404`). Outputs outside Sonarr/Radarr libraries return `0` without issuing commands or recording an attempt, and an optional `onRescanned(id)` hook allows downstream coverage caches to invalidate per item.
- **Event subscription (`subscribePostJobNotifiers`):** Listens to `jobs:progress` on `EventBus` (ignoring duplicate status emissions per job ID and `restored: true` events from cancelled line retries). When a job transitions to `completed` or `completed-with-warnings`, it reads `job.result?.outputs` (written subtitle files and/or muxed MKVs from `extract`, `translate`, `mux`, `pipeline`, and line-retry jobs) and enqueues non-empty paths into every registered notifier.
- **Coalescing window:**
  - Pending items are deduplicated in memory by key (`Map<string, T>`).
  - A trailing debounce (`POST_JOB_DEBOUNCE_MS = 5_000` ms) waits for quiet time after the latest job output before flushing.
  - A max-wait ceiling (`POST_JOB_MAX_WAIT_MS = 30_000` ms) ensures continuous multi-file batches flush periodically instead of waiting indefinitely.
  - Timers call `.unref?.()`, and `isActive()` is checked both at enqueue time and right before flushing.
- **Status tracking:** The per-job `lastStatus` map (here and in `subscribeLibraryJobInvalidation`) goes through `trackJobTransition` (`src/main/jobs/job-transitions.ts`): a terminal status (`completed`, `completed-with-warnings`, `failed`, `cancelled`, `interrupted`) removes the entry, so the map only holds live jobs. A retried job starts over at `queued` and notifies again when it completes.
- **Flush serialization:** One drain loop per notifier. A debounce or max-wait flush that fires while a request is in flight is coalesced into one more pass after it, so no two batches of the same integration are sent at once and `lastAttempt` follows send order.
- **Shutdown (`ShutdownCoordinator`):** Registered under `post-job-notifiers` in `createAppCore` (`src/main/bootstrap/create-app-core.ts`), before `jobs`, so it runs after the job disposer (LIFO). `flushAndDispose(POST_JOB_SHUTDOWN_FLUSH_MS = 2_500)` stops listening to `jobs:progress`, lets job lookups already queued finish, sends whatever is still in the debounce window right away, then disposes. The whole step is capped at 2.5 s (job disposer 5 s + 2.5 s fits the 8 s global ceiling); a request still in flight at the deadline is aborted and a warning is logged. This is best effort in memory: nothing is persisted for the next boot. `dispose()` stays as the hard stop (drops pending items, clears timers, aborts in-flight requests).
- **Last-attempt status and failure behavior:** There is **no persistent retry queue**. If `target.notify` throws, the notifier logs a warning (`logger.http.warn`) and records an in-memory `IntegrationNotifyAttempt` (`{ at, ok: false, count, error }`); successful batches record `{ at, ok: true, count }` (for Bazarr, `count` is the number of unique series/movies scanned). Each completed attempt is also emitted on `EventBus` via `integrations:attempt` so the UI updates live. Job outcomes are never affected by integration failures, and `lastAttempt` is not persisted across restarts.

---

## Library screens and Translate wizard entry

- **Sidebar & list views (`sidebar.tsx`, `src/renderer/src/pages/library/`):**
  - The **Library** sidebar group displays **Series** when `integrations.sonarr.enabled` is `true` and **Movies** when `integrations.radarr.enabled` is `true`. Connection failures render an inline alert with a link to **Settings → Integrations** rather than hiding the view.
  - `SeriesPage` and `MoviesPage` share `LibraryListView`: virtualized fixed-height rows (`LIBRARY_ROW_HEIGHT = 44`), local title search, sorting (`Title`, `Added`, `Year`, ascending/descending), a target-language selector (`Target: Default` evaluates each item's resolved language; picking a favorite language overrides the preview target), an **Incomplete** filter (`coverage < 100%` for series; missing non-forced target-language subtitle for movies, excluding `no-file`), 80 ms debounced `library:*-prioritize` calls for visible pending rows, live updates on `library:coverage-updated`, a **Refresh** button (`refresh: true`), and active-job badges (`Translating`, `Queued`) matched via `library-jobs.ts`.
- **Detail views (`SeriesDetailPage`, `MovieDetailPage`):**
  - Render proxied poster and fanart backdrop (`LibraryDetailHeader` + `usePageBackdrop`), synopsis, target-language coverage summary, missing-file / unreadable-folder warnings, and clickable subtitle tags (embedded vs loose, target-language highlight, `forced` excluded from coverage, `SDH`).
  - `SeriesDetailPage` omits episodes without files (`hasFile === false`), groups episodes into collapsible seasons (newest first, Specials last; the newest season expanded by default), and supports per-episode or per-season selection for batch translation.
- **Wizard entry (`library-wizard-entry.ts`, `library-wizard-handler.ts`, `batch-wizard.tsx`):**
  - **One episode or one movie (`series-batch` with a single episode, `movie-file`):** probes the video (`media:probe`, which includes `looseSubtitles`) and opens **Translate** in single-file mode (`translate.mode = 'single'`, `kind: 'video'`, `media.fromLibrary = true`) with the title, season/episode and target-language override seeded. `startForVideo` opens at `preset` when the video has exactly one translatable source (embedded text track or loose file, `soleSource`) and at `track` otherwise, including when there is none (own file or OpenSubtitles). A probe error shows a toast and nothing opens.
  - **Two or more episodes (`series-batch`):** opens **Translate** in batch mode (`translate.mode = 'many'`) at the `tracks` step with `librarySeeds` keyed by local file path. Seeded items skip filename parsing (`batch-rows.ts` / `batch-wizard.tsx`) and prefill TMDB `MediaRef` (directly from `tmdbId` when available, or via `media:find-by-tvdb` when Sonarr only supplies `tvdbId`), `season`/`episode` numbers, and the item's `targetLang` override (when it differs from `translation.defaultTargetLang`).
  - **Clicked loose subtitle (`series-subtitle` / `movie-subtitle`, `source === 'external'`):** opens **Translate** in single-file mode (`translate.mode = 'single'`) at the `preset` step with `kind: 'subtitle'` and seeded TMDB, episode, and target-language context (`media.fromLibrary = true`).
  - **Clicked embedded subtitle (`series-subtitle` / `movie-subtitle`, `source === 'embedded'`):** probes that single video file via `media:probe` (showing `Probing file…` on the clicked tag), matches translatable tracks by normalized language (`matchSubtitleTracks`), preselects the track (`trackAuto: true`) and opens at `preset` when exactly one track matches, or opens at `track` when zero or multiple tracks match.

---

## Operations and renderer UI

| Operation                       | Input                                                                                                         | Output                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------- | ----------------------------------------- |
| `integrations:list`             | none                                                                                                          | `Record<IntegrationId, IntegrationState>` |
| `integrations:get`              | `{ id }`                                                                                                      | `IntegrationState`                        |
| `integrations:set`              | `{ id, enabled?, url?, pathMappings?, defaultTargetLang?, tagTargetLangsEnabled?, tagTargetLangs?, apiKey? }` | `IntegrationState`                        |
| `integrations:clear-key`        | `{ id }`                                                                                                      | `IntegrationState`                        |
| `integrations:jellyfin-test`    | `{ url?, apiKey? } \| none`                                                                                   | `JellyfinServerInfo`                      |
| `integrations:jellyfin-folders` | none                                                                                                          | `JellyfinLibraryFolder[]`                 |
| `integrations:jellyfin-refresh` | none                                                                                                          | `{ refreshed: true }`                     |
| `integrations:bazarr-test`      | `{ url?, apiKey? } \| none`                                                                                   | `BazarrServerInfo`                        |
| `integrations:sonarr-test`      | `{ url?, apiKey? } \| none`                                                                                   | `SonarrServerInfo`                        |
| `integrations:sonarr-folders`   | `{ url?, apiKey? } \| none`                                                                                   | `ArrRootFolder[]`                         |
| `integrations:sonarr-tags`      | `{ url?, apiKey? } \| none`                                                                                   | `ArrTag[]`                                |
| `integrations:radarr-test`      | `{ url?, apiKey? } \| none`                                                                                   | `RadarrServerInfo`                        |
| `integrations:radarr-folders`   | `{ url?, apiKey? } \| none`                                                                                   | `ArrRootFolder[]`                         |
| `integrations:radarr-tags`      | `{ url?, apiKey? } \| none`                                                                                   | `ArrTag[]`                                |
| `integrations:last-attempt`     | `{ id }`                                                                                                      | `IntegrationNotifyAttempt \| null`        |
| `library:sonarr-series`         | `{ targetLang?, visibleIds?, refresh? } \| none`                                                              | `SonarrLibraryListResponse`               |
| `library:sonarr-series-detail`  | `{ seriesId, targetLang?, refresh? }`                                                                         | `SonarrSeriesDetail`                      |
| `library:sonarr-prioritize`     | `{ seriesIds }`                                                                                               | `{ queued: number }`                      |
| `library:radarr-movies`         | `{ targetLang?, visibleIds?, refresh? } \| none`                                                              | `RadarrLibraryListResponse`               |
| `library:radarr-movie-detail`   | `{ movieId, targetLang?, refresh? }`                                                                          | `RadarrMovieDetail`                       |
| `library:radarr-prioritize`     | `{ movieIds }`                                                                                                | `{ queued: number }`                      |

All operations are exposed identically over Electron IPC (`window.api.integrations.*`) and the headless server HTTP bridge (`/api/invoke/*`). `integrations:*-test`, `integrations:sonarr-folders`, `integrations:sonarr-tags`, `integrations:radarr-folders`, and `integrations:radarr-tags` accept optional draft `url` / `apiKey` overrides so the UI can verify unsaved edits (and list `*arr` root folders and tags) before persisting; any supplied draft key is registered with `redactor` before the request runs.

In the renderer (`src/renderer/src/pages/settings/integrations-section.tsx` and `integrations/`), **Settings → Integrations** renders `IntegrationSubtabs` (`Jellyfin`, `Bazarr`, `Sonarr`, and `Radarr` active) alongside shared reusable controls: `IntegrationKeyField` (write-only key input with **Key saved** / **Replace key** / **Remove key**), `PathMappingSection` (side-by-side comparison of BakaSub paths and remote library/root folders—or `ServerRootsBox` in server mode when the integration has no library-folder endpoint, as in `BazarrPanel`—plus validated prefix rows), `ArrLanguageSection` (Sonarr/Radarr default target language from favorites plus tag-to-language override rules under a toggle switch), `BakaSubFoldersColumn`, and `AttemptFailedNotice`. `JellyfinPanel` maps **BakaSub → Jellyfin**, `BazarrPanel` maps **Bazarr → BakaSub** (and shows a warning banner when Bazarr is enabled and `embeddedSubs === 'disabled'`), and `ArrPanel` serves both **Sonarr** and **Radarr** with **Sonarr/Radarr → BakaSub** mapping, `/api/v3/rootfolder` side-by-side comparison, and `/api/v3/tag` language overrides (including for tested draft connections).

### Standard panel contract (Jellyfin, Bazarr, Sonarr, and Radarr)

- **Immediate enable toggle:** toggling the integration switch persists `enabled` immediately.
- **Unified draft form & single highlighted Save:** URL, API key draft, and path mappings stay in local draft state (no save-on-blur) and persist together in one `integrations:set` call via the footer **Save** button (`variant="default"`), alongside **Discard changes** (`variant="ghost"`). **Test** and other actions use `variant="outline"` so **Save** is the sole highlighted action on the screen and activates/highlights only when dirty and ready.
- **Draft-aware Test gating Save:** backend `test` operations accept optional `{ url?, apiKey? }` overrides (redacting any draft `apiKey` with `redactor`) to verify unsaved edits without persisting. Any unsaved URL or API key edit keeps **Save** disabled until **Test** succeeds for the exact current URL and key; changing either field afterwards invalidates the test. Mapping-only edits enable **Save** directly when the connection is already healthy, and otherwise wait for a passing **Test**.
