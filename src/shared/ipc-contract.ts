/**
 * Single source of truth for the IPC contract shared between main, preload, and renderer.
 * Do not import zod/electron here: preload runs in a sandbox and can only `require('electron')`.
 */

export interface AppInfo {
  name: string
  /** Raw `app.getVersion()` (semver); format it for display with `isDev`. */
  version: string
  /** Unpackaged build (`electron-vite dev`): own userData, AppUserModelId and no auto-update. */
  isDev: boolean
  platform: NodeJS.Platform
  arch: string
  electron: string
  userDataPath: string
  /** Whether media-server integrations are active (always true on server; gated on desktop). */
  integrationsEnabled?: boolean
}

/**
 * Auto-update states (see docs/release.md). `unsupported`: dev, `linux-unpacked`, AppImage
 * without `APPIMAGE`, or platforms without an updater; use `fallbackUrl` for the release page.
 */
export type AppUpdateState =
  | 'idle'
  | 'checking'
  | 'available'
  | 'not-available'
  | 'downloading'
  | 'downloaded'
  | 'error'
  | 'unsupported'

export interface AppUpdateProgress {
  /** 0–100. */
  percent: number
  transferred: number
  total: number
  bytesPerSecond: number
}

/** Full updater snapshot; also the payload for the `app:update-state` push event. */
export interface AppUpdateStatus {
  state: AppUpdateState
  current: string
  /** Latest published version (set from `available` onward). */
  latest?: string
  /** Release timestamp (ISO 8601). */
  publishedAt?: string
  /** Release notes (untrusted GitHub HTML: sanitize before rendering). */
  notes?: string
  /** Download size in bytes. */
  size?: number
  /** Only in `downloading`. */
  progress?: AppUpdateProgress
  /** Only in `error`. */
  error?: IpcError
  /** `error` caused by network/HTTP failure; the app continues normally. */
  offline?: boolean
  /** Only in `unsupported`: release page URL (passes `isAllowedExternalUrl`). */
  fallbackUrl?: string
}

export interface AppUpdateInfo {
  current: string
  latest: string
  updateAvailable: boolean
  /** Release date (ISO 8601); empty when unknown. */
  publishedAt: string
  /** `true` when the check failed due to network/HTTP error. */
  offline: boolean
  notes?: string
  size?: number
  state?: AppUpdateState
  fallbackUrl?: string
  error?: IpcError
}

export type SidecarState = 'ok' | 'missing' | 'outdated' | 'unsupported'

/** Where a video tool comes from: installed by the user, or downloaded into `userData/bin`. */
export type SidecarSource = 'system' | 'downloaded'

export type SidecarLossReason = 'not-found' | 'not-running' | 'too-old'

/** A required tool the app used before and cannot use now, with no other valid copy. */
export interface SidecarLoss {
  reason: SidecarLossReason
  /** The copy used before. */
  source: SidecarSource
  path: string
  /** `too-old` only: what that copy reports now, and the oldest accepted. */
  foundVersion: string | null
  minimumVersion: string | null
}

export interface SidecarToolStatus {
  name: string
  /** `false`: never blocks `ready`, not offered for download, and emits no warning. */
  required: boolean
  /** Pinned version for the downloaded copy (manifest). */
  requiredVersion: string
  installedVersion: string | null
  /** Origin of the active copy; `null` when none is available. */
  source: SidecarSource | null
  state: SidecarState
  /** Absolute path to the executable when installed and valid. */
  path: string | null
  lost: SidecarLoss | null
}

export interface SidecarReport {
  checkedAt: string
  manifestUpdatedAt: string
  offline: boolean
  installDir: string
  tools: SidecarToolStatus[]
  /** `true` when all required tools are `ok`. */
  ready: boolean
}

/** Failed artifact unit; other artifacts remain installed. */
export interface SidecarInstallFailure {
  tools: string[]
  code: string
  message: string
}

/** One archive the download would fetch: the tools it carries and the server it comes from. */
export interface SidecarDownloadItem {
  tools: Array<{ name: string; version: string }>
  host: string
}

/** What `sidecars:install` would fetch for the same tools; shown in the app before it starts. */
export interface SidecarDownloadPlan {
  /** Where the archives are unpacked after their SHA-256 is checked. */
  installDir: string
  items: SidecarDownloadItem[]
}

export type SidecarInstallResult =
  | { outcome: 'installed'; tools: string[]; failures?: SidecarInstallFailure[] }
  | { outcome: 'declined' }
  | { outcome: 'cancelled' }

export type SidecarPhase = 'downloading' | 'extracting' | 'probing' | 'done'

export interface SidecarProgress {
  /** Tools served by the same artifact, e.g. `"mkvextract+mkvmerge"`. */
  archive: string
  phase: SidecarPhase
  received: number
  total: number | null
}

export interface MemoryStats {
  rows: number
  /** Disk size in bytes of the Job Memory table and indexes. */
  bytes: number
  /** ISO 8601 of the oldest `last_used_at`; `null` when the cache is empty. */
  oldestUsedAt: string | null
}

/** "Unused for more than N days", or clear all. */
export type MemoryPruneScope = 1 | 3 | 7 | 30 | 'all'

export interface MemoryPruneResult {
  deleted: number
  /** Stats after pruning (disk size already reflects `incremental_vacuum`). */
  stats: MemoryStats
}

/**
 * Settings readable and writable by the renderer (`settings:get`/`settings:update`).
 * Internal keys (e.g. `models.cache`) are never exposed here.
 */
export interface PublicSettings {
  'translation.defaultModel': string | null
  'translation.defaultTargetLang': string | null
  'translation.defaultPresetId': string
  'translation.targetLangs': string[]
  'models.favorites': string[]
  'jobs.concurrency': number
  'preflight.autoConfirmBelowUsd': number
  'tracks.preferredSourceLangs': string[]
  'logs.level': 'info' | 'debug'
  /** Silent update check ~30s after boot. Never downloads or installs automatically. */
  'updates.autoCheck': boolean
  /** Native OS notifications (only when unfocused). Master toggle silences all categories. */
  'notifications.enabled': boolean
  /** Standalone job completed, completed with warnings, failed, or awaiting confirmation. */
  'notifications.job': boolean
  /** Batch completed or awaiting confirmation (one aggregated notification per batch). */
  'notifications.batch': boolean
  /** New version available. */
  'notifications.update': boolean
  /** Whether the TMDB key prompt shown after the first translation was dismissed. */
  'tmdb.inviteDismissed': boolean
  /** Screens without own artwork show dimmed artwork from a queued title (picked per session). */
  'ui.historyBackdrop': boolean
  /** `null` = system language (`navigator.language`). */
  'ui.language': AppLanguage | null
  /** Last output mode chosen when translating a video; used as the initial UI selection. */
  'output.mode': OutputMode
  /** Last naming scheme chosen when extracting subtitles. */
  'output.extractNaming': ExtractNaming
  /** Last cleanup options chosen when translating; used as the initial UI selection. */
  'translation.cleanup': SubtitleCleanupOptions
  /** Advanced (Settings -> Advanced). See docs/rate-limits.md. */
  'llm.rateLimit.freeRpm': number
  'llm.rateLimit.paidRpm': number | null
  'llm.rateLimit.freeTier': FreeTierSetting
  'llm.retry.maxThrottled': number
  'llm.retry.maxTransient': number
  'llm.retry.baseDelayMs': number
  'llm.retry.maxDelayMs': number
  'llm.retry.chunkRounds': number
  /** Parallel lanes per file (`1` = sequential). */
  'llm.concurrency.perJob': number
  /** Global cap of in-flight requests across all jobs, per tier. */
  'llm.concurrency.paidMaxInFlight': number
  'llm.concurrency.freeMaxInFlight': number
}

/**
 * Recommended ranges for concurrency settings. Outside these bounds the UI warns without
 * blocking; hard limits are enforced by the main-process schema.
 */
export const CONCURRENCY_RECOMMENDED = {
  'llm.concurrency.perJob': { min: 2, max: 4 },
  'llm.concurrency.paidMaxInFlight': { min: 4, max: 12 },
  'llm.concurrency.freeMaxInFlight': { min: 2, max: 3 }
} as const satisfies Partial<Record<keyof PublicSettings, { min: number; max: number }>>

/** Supported UI languages (user guides follow the same language). */
export const APP_LANGUAGES = ['en', 'pt-BR'] as const
export type AppLanguage = (typeof APP_LANGUAGES)[number]

export type FreeTierSetting = 'auto' | 'under-10' | 'over-10'

/** Daily quota for `:free` OpenRouter models (resets at 00:00 UTC). */
export interface FreeQuotaStatus {
  /** `unknown`: `GET /key` did not respond (no key or offline); assumes 50/day. */
  tier: 'under-10' | 'over-10' | 'unknown'
  /** `override`: pinned in Settings (`llm.rateLimit.freeTier`). */
  source: 'auto' | 'override'
  limit: number
  used: number | null
  remaining: number | null
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

/** Single JSON-lines log entry, already scrubbed of secrets. */
export interface LogEntry {
  /** ISO 8601 (legacy plain-text lines keep their original timestamp). */
  time: string
  level: LogLevel
  /** `app`, `db`, `ipc`, `sidecar`, `llm`, `jobs`, `renderer`, etc. */
  scope: string
  msg: string
  /** Present on all entries logged during a job's execution. */
  jobId?: string
  /** Error (code + stack), tool stderr, HTTP response body, etc. */
  detail?: string
}

export interface LogTailQuery {
  /** 1..2000, default 500. */
  limit?: number
  minLevel?: LogLevel
  scopes?: string[]
  jobId?: string
}

export interface LogTailResult {
  /** Oldest first. */
  entries: LogEntry[]
  /**
   * With `jobId` only: whether log files still cover the job from the start. `false` = older
   * lines were dropped by rotation (UI falls back to `result.logExcerpt`). `null` = no `jobId`
   * or unknown job.
   */
  complete: boolean | null
}

/** Scope for `logs:export`: omit `jobId` for all files, or set it for a single job. */
export interface LogExportQuery {
  jobId?: string
}

export interface RendererErrorReport {
  level: 'warn' | 'error'
  message: string
  stack?: string
  /** `boundary` (React), `window` (onerror), `promise` (unhandledrejection). */
  source: 'boundary' | 'window' | 'promise'
}

/** TMDB media context. `series` maps to TV on TMDB. */
export type MediaKind = 'movie' | 'series'

export interface MediaRef {
  provider: 'tmdb'
  id: number
  kind: MediaKind
}

/** Artwork URLs use `bakasub-media://...`: main downloads and caches them; renderer never hits the network. */
export interface MediaSearchResult extends MediaRef {
  title: string
  originalTitle?: string
  year?: number
  posterUrl?: string
}

export interface MediaDetails extends MediaSearchResult {
  genres: string[]
  /** TMDB genre IDs (16 = Animation, 99 = Documentary): stable unlike localized names. */
  genreIds?: number[]
  /** TMDB ISO 639-1 code (e.g. `ja`). */
  originalLanguage?: string
  /** ISO 3166-1 (`JP`); series use `origin_country`, movies use `production_countries`. */
  originCountries?: string[]
  /** Minutes (movie) or typical episode duration (series). */
  runtime?: number
  synopsis: string
  backdropUrl?: string
}

export interface EpisodeDetails {
  season: number
  episode: number
  title: string
  synopsis?: string
}

/** Metadata extracted from the filename by the release-name parser. */
export interface ReleaseNameInfo {
  title: string
  year?: number
  season?: number
  episode?: number
  /** Absolute anime numbering (`Show - 28`): user maps it to season/episode. */
  absoluteEpisode?: number
}

/**
 * Auto-identification result. `matched` only when title (and year, if present in filename)
 * match; otherwise `not-found` so the user can search. `no-key`: TMDB key not configured.
 */
export interface MediaIdentification {
  release: ReleaseNameInfo
  status: 'matched' | 'not-found' | 'no-key' | 'offline'
  match: MediaDetails | null
  episode: EpisodeDetails | null
}

export interface MediaContextLookup {
  details: MediaDetails
  episode: EpisodeDetails | null
}

export interface TmdbKeyStatus {
  present: boolean
}

export interface OpenSubtitlesStatus {
  keyPresent: boolean
  username: string | null
}

export interface SubtitleSearchRequest {
  videoPath: string
  query?: string
  languages: string[]
  season?: number
  episode?: number
}

export interface SubtitleSearchResult {
  fileId: number
  release: string
  language: string
  downloads: number
  hashMatch: boolean
  hearingImpaired: boolean
  machineTranslated: boolean
  trusted: boolean
  fps?: number
  uploader?: string
}

export interface SubtitleSearchResponse {
  query: string
  season?: number
  episode?: number
  /**
   * `/login` `ErrorCode` when the saved account failed to sign in and search fell back to
   * anonymous: `OPENSUBTITLES_AUTH` = invalid credentials (re-login); other codes = transient
   * failure. Absent when no account is saved or login succeeded.
   */
  accountError?: string
  results: SubtitleSearchResult[]
}

export interface SubtitleDownload {
  path: string
  name: string
  format: SubtitleTextFormat
  cached: boolean
  remaining?: number
  resetAt?: string
}

export interface ApiKeyStatus {
  present: boolean
  /** `os`: protected by the OS keychain; `none`: no keyring available (UI should warn). */
  protection: 'os' | 'none'
}

export interface DashboardKeyStatus {
  present: boolean
}

export interface GeneratedDashboardKey {
  present: true
  /** Returned once on creation/rotation so the user can copy it; never readable again. */
  key: string
}

export const INTEGRATION_IDS = ['jellyfin', 'bazarr', 'sonarr', 'radarr'] as const
export type IntegrationId = (typeof INTEGRATION_IDS)[number]

export interface PathMapping {
  from: string
  to: string
}

export interface ArrTag {
  id: number
  label: string
}

export interface ArrTagLanguageRule {
  tagId: number
  /** Cached tag label for display when the server is unreachable. */
  tagLabel?: string
  /** Canonical BCP-47 target language tag (must be in `translation.targetLangs`). */
  targetLang: string
}

export interface IntegrationConfig {
  enabled: boolean
  url: string
  pathMappings: PathMapping[]
  /** Sonarr/Radarr only: default target language (BCP-47) for scanned items; omitted/`null` uses BakaSub's global default. */
  defaultTargetLang?: string | null
  /** Sonarr/Radarr only: whether tag-based target language overrides are active. */
  tagTargetLangsEnabled?: boolean
  /** Sonarr/Radarr only: tag-to-target-language override rules (first matching tag wins). */
  tagTargetLangs?: ArrTagLanguageRule[]
}

/** Public view of an integration: the API key itself never leaves Main/server. */
export interface IntegrationState extends IntegrationConfig {
  hasKey: boolean
}

export type IntegrationsMap = Record<IntegrationId, IntegrationState>

export interface IntegrationSetRequest {
  id: IntegrationId
  enabled?: boolean
  url?: string
  pathMappings?: PathMapping[]
  defaultTargetLang?: string | null
  tagTargetLangsEnabled?: boolean
  tagTargetLangs?: ArrTagLanguageRule[]
  /**
   * Write-only API key update:
   * - omitted: keep the stored key unchanged
   * - non-empty string: store/overwrite the key in the vault
   * - `null`: remove the key from the vault (`hasKey` becomes `false`)
   */
  apiKey?: string | null
}

export interface IntegrationTestRequest {
  url?: string
  apiKey?: string
}

export type JellyfinTestRequest = IntegrationTestRequest
export type BazarrTestRequest = IntegrationTestRequest
export type SonarrTestRequest = IntegrationTestRequest
export type RadarrTestRequest = IntegrationTestRequest

export interface JellyfinServerInfo {
  serverName: string
  version: string
}

export interface JellyfinLibraryFolder {
  name: string
  locations: string[]
}

export type BazarrEmbeddedSubsSetting = 'enabled' | 'disabled' | 'unknown'

export interface BazarrServerInfo {
  version: string
  embeddedSubs: BazarrEmbeddedSubsSetting
}

export interface ArrServerInfo {
  appName: string
  version: string
}

export type SonarrServerInfo = ArrServerInfo
export type RadarrServerInfo = ArrServerInfo

export interface ArrRootFolder {
  id: number
  path: string
  accessible: boolean
  freeSpace: number | null
}

/** Result of the latest post-job notification attempt sent to an integration (in-memory only). */
export interface IntegrationNotifyAttempt {
  /** ISO 8601 timestamp of the attempt. */
  at: string
  ok: boolean
  /** Number of paths/items included in the notification batch. */
  count: number
  /** Stable error code (`AppErrorCode`) when `ok` is `false`. */
  error?: string
}

export interface GlossaryEntry {
  source: string
  target?: string
  rule?: string
}

/** Free-form label ("Anime", "Sitcom"...); informational only, not injected into prompts. */
export type MediaType = string

/**
 * Translation preset: style only (prompt, temperature, glossary, media type). Model and target
 * language are chosen per job (defaults in settings). Built-ins (`builtin: true`, `builtin:*`
 * IDs) are immutable; custom presets are created from scratch or duplicated (`copiedFrom`).
 */
export interface Preset {
  id: string
  builtin: boolean
  name: string
  mediaType: MediaType
  temperature: number
  /** Style guidance for the media type (injected into the System Prompt before fixed rules). */
  prompt: string
  glossary: GlossaryEntry[]
  copiedFrom: string | null
  /** `null` for built-in presets. */
  createdAt: string | null
}

export type PresetInput = Pick<Preset, 'name' | 'mediaType' | 'temperature' | 'prompt' | 'glossary'>

/** Text subtitle formats the app reads, translates, and writes (file extension is the ID). */
export type SubtitleTextFormat = 'srt' | 'ass' | 'ssa' | 'vtt'

export type LibrarySubtitleSource = 'embedded' | 'external'

/** Subtitle discovered on a Sonarr/Radarr item (`mediaInfo.subtitles` or loose file in folder). */
export interface LibrarySubtitle {
  source: LibrarySubtitleSource
  /** Canonical BCP-47 tag (`en`, `pt-BR`, `ja`…), or `null` when unknown / omitted from filename. */
  language: string | null
  forced: boolean
  sdh: boolean
  /** Present on `external` subtitles (`srt` | `ass` | `ssa` | `vtt`). */
  format?: SubtitleTextFormat
  /** Mapped local path; present on `external` subtitles. */
  path?: string
}

export interface LibraryItemWarning {
  code: 'folder-unreadable'
  path: string
}

export type SeriesCoverage =
  | { state: 'pending' }
  /**
   * Bazarr has no language profile for the series (or nothing BakaSub can count in it): no X/Y is
   * computed, and the series is left out of the "Incomplete" filter and the pending count.
   * Only with the Bazarr integration on and Bazarr knowing the series.
   */
  | { state: 'not_wanted' }
  | {
      state: 'ready'
      /** Episodes with a file that have >= 1 non-forced subtitle matching the target language. */
      covered: number
      /** Episodes with a file (`hasFile === true`). */
      total: number
      /** Episodes with a file whose mapped path was not found on disk. */
      missingFiles: number
      /** Unreadable folder warnings encountered while scanning the series. */
      warningsCount: number
    }
  | { state: 'error'; code: string; message: string }

export interface SonarrLibrarySeriesItem {
  id: number
  title: string
  year: number
  tmdbId: number | null
  tvdbId: number | null
  imdbId: string | null
  path: string
  audioLanguage: string | null
  status: string | null
  overview: string | null
  added: string | null
  posterUrl: string | null
  backdropUrl: string | null
  /** Effective target language resolved from Sonarr tag overrides, Sonarr default, or BakaSub global default. */
  targetLang?: string | null
  coverage: SeriesCoverage
}

export interface SonarrLibraryListRequest {
  targetLang?: string
  visibleIds?: number[]
  refresh?: boolean
}

export interface SonarrLibraryListResponse {
  targetLang: string | null
  items: SonarrLibrarySeriesItem[]
  computing: boolean
  pendingCount: number
}

export interface SonarrEpisodeItem {
  id: number
  seriesId: number
  episodeFileId: number
  seasonNumber: number
  episodeNumber: number
  title: string
  airDate: string | null
  overview: string | null
  /** Mapped local path to the episode video file. */
  path: string
  audioLanguage: string | null
  fileMissing: boolean
  warnings: LibraryItemWarning[]
  subtitles: LibrarySubtitle[]
  covered: boolean
}

export interface SonarrSeriesDetail {
  series: Omit<SonarrLibrarySeriesItem, 'coverage'>
  targetLang: string | null
  /**
   * Bazarr marks the whole series "not wanted" (no language profile). `coverage` and each
   * episode's `covered` stay computed so the user can pick episodes by hand; the UI shows the
   * state instead of X/Y.
   */
  notWanted: boolean
  coverage: {
    covered: number
    total: number
    missingFiles: number
    warningsCount: number
  }
  episodes: SonarrEpisodeItem[]
}

export type MovieCoverage =
  | { state: 'pending' }
  | { state: 'no-file' }
  /**
   * Bazarr has no language profile for the movie (or nothing BakaSub can count in it): `covered`
   * is not computed. The scanned subtitles stay available so it can still be translated by hand.
   */
  | {
      state: 'not_wanted'
      fileMissing: boolean
      subtitles: LibrarySubtitle[]
      warnings: LibraryItemWarning[]
    }
  | {
      state: 'ready'
      covered: boolean
      fileMissing: boolean
      subtitles: LibrarySubtitle[]
      warnings: LibraryItemWarning[]
    }
  | { state: 'error'; code: string; message: string }

export interface RadarrLibraryMovieItem {
  id: number
  title: string
  year: number
  tmdbId: number | null
  imdbId: string | null
  hasFile: boolean
  path: string
  filePath: string | null
  audioLanguage: string | null
  overview: string | null
  added: string | null
  posterUrl: string | null
  backdropUrl: string | null
  /** Effective target language resolved from Radarr tag overrides, Radarr default, or BakaSub global default. */
  targetLang?: string | null
  coverage: MovieCoverage
}

export interface RadarrLibraryListRequest {
  targetLang?: string
  visibleIds?: number[]
  refresh?: boolean
}

export interface RadarrLibraryListResponse {
  targetLang: string | null
  items: RadarrLibraryMovieItem[]
  computing: boolean
  pendingCount: number
}

export interface RadarrMovieDetail {
  movie: Omit<RadarrLibraryMovieItem, 'coverage'>
  targetLang: string | null
  coverage: Exclude<MovieCoverage, { state: 'pending' | 'error' }>
}

export interface LibraryCoverageUpdatedEvent {
  service: 'sonarr' | 'radarr'
  ids: number[]
  invalidated?: boolean
}

export type JobKind = 'extract' | 'translate' | 'mux' | 'pipeline'
export type JobStatus =
  | 'queued'
  | 'running'
  /** Reserved for preflight (inactive in this version). */
  | 'awaiting-confirmation'
  | 'completed'
  | 'completed-with-warnings'
  | 'failed'
  | 'cancelled'
  | 'interrupted'
export type JobStep = 'probe' | 'extract' | 'preflight' | 'translate' | 'validate' | 'write' | 'mux'

export interface JobMediaRequest {
  ref: MediaRef
  season?: number
  episode?: number
}

export interface MuxOptions {
  /** New track becomes `default` and original subtitles lose `default`. Default `true`. */
  setDefault?: boolean
  /** Keeps original subtitles in the new MKV. Default `true`. */
  keepOriginalSubtitles?: boolean
}

/**
 * `pipeline` output: `mux` (new MKV, default), `subtitle` (subtitle file beside the video, MKV
 * untouched), or `both`.
 */
export type OutputMode = 'mux' | 'subtitle' | 'both'

/**
 * Extracted subtitle naming: `player` = `<base>.<lang>.<ext>` (auto-loaded by players; multiple
 * tracks of the same language become `<base>.<lang>.<n>.<ext>`), `track` = `<base>.<trackId>.<lang>.<ext>`.
 */
export type ExtractNaming = 'player' | 'track'

/**
 * Job Memory mode for a translation job: `use` (default) reads and writes the cache; `skip`
 * treats all lines as misses while still writing, so new translations overwrite stale entries.
 */
export type JobMemoryMode = 'use' | 'skip'

/**
 * Optional pre-translation subtitle cleanup (SRT and WebVTT; ASS/SSA untouched). Frozen in the
 * spec and reused on retry. Absent = no cleanup. Mirrors parser `CleanupOptions`.
 */
export interface SubtitleCleanupOptions {
  hearingImpaired: boolean
  /** Only effective when `hearingImpaired` is enabled. */
  keepLyrics: boolean
  removeTags: boolean
  removeEmoji: boolean
}

/** Summary of cleanup changes: removed cues and cues whose text was modified. */
export interface SubtitleCleanupReport {
  removedCues: number
  changedCues: number
}

/**
 * A downloaded subtitle that was not recognized as made for the video (no hash match), so it may
 * be out of sync. `frameRates` only when both are known and differ.
 */
export interface SubtitleSyncRisk {
  frameRates?: { subtitle: number; video: number }
}

/** Request from the renderer. Paths come from dialogs/drag & drop and are revalidated in main. */
export type JobCreateRequest =
  | {
      kind: 'extract'
      source: string
      trackIds: number[]
      options?: {
        /** Default: `player` for a single track, `track` for multiple tracks. */
        naming?: ExtractNaming
      }
    }
  | {
      kind: 'translate'
      source: string
      /** Default: `translation.defaultPresetId`. */
      presetId?: string
      /** OpenRouter model ID. Default: `translation.defaultModel`. */
      model?: string
      /** User notes/context (synopsis, characters...), up to 4000 chars; injected into `<media>`. */
      notes?: string
      /**
       * TMDB context selected in the UI (only when "Include" is checked). Main fetches and freezes
       * the details on the job.
       */
      media?: JobMediaRequest
      /** Default: `translation.defaultTargetLang`. */
      targetLang?: string
      sourceLang?: string
      /** Pauses at `awaiting-confirmation` with the cost estimate. Default `true`. */
      confirmBeforeTranslate?: boolean
      /** Internal to main (batches): defers cost confirmation to the batch total. */
      deferConfirmToBatch?: boolean
      /** Default `use`. Frozen in the spec; retry inherits (or overrides via `jobs:retry`). */
      memory?: JobMemoryMode
      cleanup?: SubtitleCleanupOptions
    }
  | {
      kind: 'mux'
      source: string
      subtitles: { path: string; language: string; name?: string; default?: boolean }[]
      options?: MuxOptions
    }
  | {
      kind: 'pipeline'
      source: string
      /** Exactly one of `trackId` and `subtitle` (a subtitle from outside the video). */
      trackId?: number
      subtitle?: { path: string; language?: string; syncRisk?: SubtitleSyncRisk }
      /** Default: `translation.defaultPresetId`. */
      presetId?: string
      /** OpenRouter model ID. Default: `translation.defaultModel`. */
      model?: string
      /** User notes/context (synopsis, characters...), up to 4000 chars; injected into `<media>`. */
      notes?: string
      /**
       * TMDB context selected in the UI (only when "Include" is checked). Main fetches and freezes
       * the details on the job.
       */
      media?: JobMediaRequest
      /** Default: `translation.defaultTargetLang`. */
      targetLang?: string
      sourceLang?: string
      options?: MuxOptions & {
        /** Default `mux`. */
        outputMode?: OutputMode
        /** @deprecated Use `outputMode`: `true` = `both`. Ignored when `outputMode` is set. */
        alsoWriteSubtitle?: boolean
        includeSourceSubtitle?: boolean
      }
      /** Pauses at `awaiting-confirmation` with the cost estimate. Default `true`. */
      confirmBeforeTranslate?: boolean
      /** Internal to main (batches): defers cost confirmation to the batch total. */
      deferConfirmToBatch?: boolean
      /** Default `use`. Frozen in the spec; retry inherits (or overrides via `jobs:retry`). */
      memory?: JobMemoryMode
      cleanup?: SubtitleCleanupOptions
    }

/** `[from, to)` indices in the translatable timeline (`timeIndex`). */
export type TimelineRange = readonly [from: number, to: number]

/**
 * Translation progress across the episode. Compacted ranges spanning `0..total`.
 * `active` = chunks in flight; `lanes` = each lane's segment (boundaries mark parallelism splits).
 */
export interface TranslationTimeline {
  total: number
  cached: TimelineRange[]
  translated: TimelineRange[]
  failed: TimelineRange[]
  active: TimelineRange[]
  lanes: TimelineRange[]
}

export interface JobProgress {
  step: JobStep | null
  /** `0..1` within the current step, when known. */
  stepFraction?: number
  translation?: {
    done: number
    total: number
    cached: number
    /** Completed, total, and in-flight chunks (lanes run in parallel). */
    chunk?: { completed: number; count: number; inFlight: number }
    timeline?: TranslationTimeline
  }
  cost?: number
  /**
   * Waiting on OpenRouter: `rate-limit` (per-minute cap), `cooldown` (recent 429 on this tier;
   * shared across jobs), `backoff` (retry after error). Absent when actively working.
   */
  waiting?: { reason: 'rate-limit' | 'cooldown' | 'backoff'; untilMs: number }
}

/**
 * Cue left in the source language. `excerpt`/`location` come from the source document (same
 * format as `CoverageEntry`); absent on jobs recorded before these fields existed.
 */
export interface FailedLine {
  cueId: number
  reason: 'UNTRANSLATED_VALIDATION_FAILED' | 'UNTRANSLATED_CONTENT_FILTERED'
  /** <= 120 chars, control characters rendered visibly. */
  excerpt?: string
  location?: { line: number; endLine: number; startMs?: number; endMs?: number }
}

/** Single cue where a term appears: plain-text source and translation (<= 120 chars). */
export interface TermOccurrence {
  cueId: number
  line: number
  startMs: number
  source: string
  translation: string
}

/** One translation variant of a term and how many cues use it. */
export interface TermVariant {
  /** Surface form in the translation (most frequent spelling). */
  text: string
  cues: number
  /** Term was kept as in the source. */
  kept: boolean
  /** Up to 3 example cues. */
  examples: TermOccurrence[]
}

/** Recurring source term translated in more than one way in the same file. */
export interface TermVariation {
  /** Most frequent spelling in the source (e.g. `"Bro"`). */
  term: string
  /** Translated cues containing this term. */
  cues: number
  /** Ordered by frequency descending. Always >= 2. */
  variants: TermVariant[]
  /** Cues containing the term where none of the variants matched (rephrasing, omission). */
  unmatched: number
  /** Set when the preset glossary already pinned this term (`target`) yet variation still occurred. */
  glossaryTarget?: string
}

/**
 * Glossary entry (with `target`) whose target is missing from some cues containing the source
 * term. Informational only: never fails or blocks the job.
 */
export interface GlossaryDeviation {
  source: string
  target: string
  /** Translated cues containing the source term. */
  cues: number
  /** Subset of `cues` missing the expected target. */
  deviations: number
  /** Up to 3 cues missing the target. */
  examples: TermOccurrence[]
}

/**
 * Local post-translation consistency pass (no LLM): recurring source terms (names, nicknames,
 * capitalized terms) and the different ways they were translated.
 */
export interface TermConsistencyReport {
  /** Compared cues (actually translated; cues left identical to source are excluded). */
  analyzedCues: number
  /** Recurring terms examined. */
  candidates: number
  /** Only terms with variation, ordered most to least frequent. */
  terms: TermVariation[]
  /** Job preset where the chosen variant can be pinned. */
  preset: { id: string; name: string }
  /** Adherence to the preset glossary (entries with deviations only). Informational. */
  glossaryDeviations?: GlossaryDeviation[]
}

/**
 * Something a job went through that did not stop it. The Main records the facts and the
 * interface words them in the app language.
 */
export type JobWarning =
  | { code: 'free-quota'; requests: number; remaining: number }
  /** TMDB context was asked for and could not be fetched (the reason is in `PromptSummary`). */
  | { code: 'media-not-sent'; notesSent: boolean }
  /** Problems the subtitle writer repaired (parser diagnostic codes). */
  | { code: 'auto-fixed'; fixes: string[] }
  /** No endpoint accepted the stricter answer format, so a simpler one was used. */
  | { code: 'output-mode'; model: string; from: string; to: string }
  /** Subtitle extracted from an MP4: SRT keeps italics and bold, other formatting is lost. */
  | { code: 'mp4-extracted' }
  /** The MP4's own subtitles were kept in the MKV, converted without italics and bold. */
  | { code: 'mp4-originals' }
  /** The external tool's own words (mkvtoolnix), in its language. */
  | { code: 'tool'; message: string }

/**
 * Last `warn`/`error` log lines for the job, captured on completion (capped by line count and
 * bytes) and scrubbed. Each line is a JSON `LogEntry`. Survives `main.log` rotation.
 */
export interface JobLogExcerpt {
  lines: string[]
  /** More lines existed than the cap; oldest were dropped. */
  truncated: boolean
}

export interface JobResult {
  outputs: string[]
  /** Written subtitle path (`translate`/`pipeline` with `subtitle`/`both` output); also listed in `outputs`. */
  subtitle?: string
  /** A plain string is the sentence a job saved before warnings had codes. */
  warnings: (JobWarning | string)[]
  usage?: {
    requests: number
    promptTokens: number
    completionTokens: number
    cachedTokens: number
    cost: number
    costIncomplete: boolean
  }
  /**
   * `misses` includes `copies` (cues filled from another cue's translation; absent on older
   * jobs). `skipped`: job bypassed saved translations (`memory: 'skip'`); `hits` is 0.
   */
  cache?: { hits: number; misses: number; copies?: number; skipped?: boolean }
  failedLines?: FailedLine[]
  /** Terms translated inconsistently (absent on jobs created before this pass). */
  consistency?: TermConsistencyReport
  /** User dismissed consistency suggestions on this job (`jobs:dismiss-consistency`). */
  consistencyDismissed?: boolean
  /** Cleanup summary on the translated subtitle (jobs with `cleanup` only). */
  cleanup?: SubtitleCleanupReport
  /** Preflight estimate (full coverage is fetched via `jobs:preflight`). */
  preflight?: PreflightEstimate
  /**
   * Retries of cues left untranslated (`jobs:retry-lines`). `usage`, `cache`, and `preflight`
   * remain those of the full translation; this holds the latest retry (`lines` sent, `translated`
   * applied to the output) and cumulative usage across retries.
   */
  lineRetry?: {
    lines: number
    translated: number
    usage?: NonNullable<JobResult['usage']>
  }
  /** Summary of job warnings and errors from the log; saved right after reaching a terminal state. */
  logExcerpt?: JobLogExcerpt
}

/** Media metadata frozen on the job for the queue (title, artwork, episode). Excludes synopsis. */
export interface JobMediaSummary {
  title: string
  kind: MediaKind
  year?: number
  posterUrl?: string
  backdropUrl?: string
  episode?: { season: number; episode: number; title: string }
}

/**
 * How a `translate`/`pipeline` job was set up, frozen in its spec at creation: editing or deleting
 * the preset later does not change it. Fields missing = not recorded (spec persisted before them).
 */
export interface JobTranslationSummary {
  /** OpenRouter model id actually used. */
  model?: string
  /** Preset as it was named when the job was created. */
  preset?: { id: string; name: string }
  targetLang?: string
  /**
   * The language of the source: frozen in the spec, else the one of the extracted track. Absent =
   * unknown (left to the model).
   */
  sourceLang?: string
  /** The external subtitle may be out of sync with the video (see `SubtitleSyncRisk`). */
  syncRisk?: SubtitleSyncRisk
}

export interface Job {
  id: string
  kind: JobKind
  batchId: string | null
  status: JobStatus
  /** Current step (`running`) or where it stopped (`failed`/`cancelled`/`interrupted`). */
  step: JobStep | null
  /** Source filename (displayed in lists without unnecessarily exposing full paths). */
  source: string
  progress: JobProgress
  /** Only when media context is included. */
  media?: JobMediaSummary
  /** `translate`/`pipeline` only: model, preset, and languages frozen in the spec. */
  translation?: JobTranslationSummary
  /** `translate`/`pipeline` only: mode frozen in the spec (legacy jobs default to `use`). */
  memory?: JobMemoryMode
  result: JobResult | null
  error: { code: string; message: string } | null
  attempt: number
  createdAt: string
  updatedAt: string
  startedAt: string | null
  finishedAt: string | null
  /** Set when removed from the Queue (`jobs:remove`). Absent = in Queue. Archived jobs cannot resume (`JOB_ARCHIVED`). */
  archivedAt?: string
}

/** Statuses shown in History: all terminal jobs, whether queued or archived. */
export type JobHistoryStatus =
  'completed' | 'completed-with-warnings' | 'failed' | 'cancelled' | 'interrupted'

export interface JobHistoryRequest {
  limit: number
  offset: number
  /** Absent = all terminal statuses. */
  status?: JobHistoryStatus
  /** Job creation window (ISO 8601; `from` inclusive, `to` exclusive). */
  from?: string
  to?: string
  /** Source filename or media title (case- and accent-insensitive). See `JobRepository.historyPage`. */
  query?: string
}

/** Same shape as `JobRepository.listPage`; `Job.archivedAt` set means archived. */
export interface JobHistoryPage {
  total: number
  items: Job[]
  hasMore: boolean
}

/** Single job by ID, or archived jobs older than N days. */
export type JobPurgeRequest = { id: string } | { olderThanDays: number }

export interface JobPurgeResult {
  deleted: number
}

export interface JobProgressEvent {
  id: string
  status: JobStatus
  progress: JobProgress
  /** Set when a line-retry was cancelled and the previous result was restored without rewriting outputs. */
  restored?: true
}

export interface SubtitleTrackInfo {
  id: number
  codecId: string
  /** `null` = not translatable/extractable in this version (see `unsupported`). */
  format: SubtitleTextFormat | null
  unsupported?: 'image-based' | 'no-parser'
  /** MP4 only: the track ID inside the file. */
  streamId?: number
  language?: string
  name?: string
  default: boolean
  forced: boolean
  eventCount?: number
}

/** Loose subtitle file next to a video (`<base>.<lang>[.forced|.sdh].srt`, `.ass`, `.ssa`, `.vtt`). */
export interface LooseSubtitleInfo {
  /** Absolute path of the file; usable as `subtitle.path` of a `pipeline` job or batch item. */
  path: string
  format: SubtitleTextFormat
  /** Canonical BCP-47 tag, or `null` when the file name carries no language. */
  language: string | null
  forced: boolean
  sdh: boolean
  /** Output of an earlier BakaSub run (`<base>.<target>.<ext>` or `.bakasub.`): never a source. */
  bakasubOutput: boolean
}

export interface MediaProbe {
  /** The source is an MP4: extracting its subtitles takes ffmpeg. */
  mp4?: true
  subtitles: SubtitleTrackInfo[]
  attachments: number
  /** Frames per second of the first video track; absent when the file does not say. */
  fps?: number
  /**
   * Loose subtitles in the video's folder, in natural name order. Only `media:probe` fills it
   * (empty when the folder is unreadable or has none); batch planning leaves it out.
   */
  looseSubtitles?: LooseSubtitleInfo[]
}

export interface ModelSummary {
  id: string
  name: string
  contextLength: number | null
  maxCompletionTokens: number | null
  isModerated: boolean
  /** USD per token; `null` = dynamic pricing. */
  pricing: { prompt: number; completion: number } | null
  structuredOutputs: boolean
  responseFormat: boolean
  /** Tokenizer family (GPT, Claude...): only GPT has exact local token counting. */
  tokenizer?: string
  /**
   * Estimated USD cost for a reference episode (40 min, 800 cues) using catalog pricing.
   * `null` for dynamic pricing.
   */
  episodeCost: number | null
}

export interface ModelList {
  models: ModelSummary[]
  /** Recommended model IDs for subtitles present in the catalog, in curated order. */
  recommended: string[]
  fetchedAt: string
  offline: boolean
}

export type OpenDialogKind = 'media' | 'subtitle' | 'any'

export type BatchKind = 'extract' | 'translate' | 'pipeline' | 'mux'

export type BatchSource =
  { type: 'folder'; path: string; recursive?: boolean } | { type: 'files'; paths: string[] }

export interface BatchPlanRequest {
  kind: Exclude<BatchKind, 'mux'>
  source: BatchSource
  /**
   * `pipeline`: language the batch will translate into. It lets the plan recognize the file the
   * app writes for it (`<base>.<target>.<ext>`) as an earlier output, never a source.
   */
  targetLang?: string
}

/** Plan request for a `mux` batch: folder or loose files mixing MKVs and subtitles. */
export interface BatchMuxPlanRequest {
  kind: 'mux'
  source: BatchSource
}

export interface BatchPlanItem {
  path: string
  /** Relative to the batch folder (or basename only for loose files). */
  relPath: string
  /** MKV tracks (`extract`/`pipeline`). */
  tracks?: SubtitleTrackInfo[]
  /** Auto-selected tracks: multiple for `extract`, one for `pipeline`, none for `translate`. */
  selected: number[]
  /**
   * `pipeline`: loose subtitle selected as the item's source (`selected` is empty). Same shape as
   * `subtitle` in `batches:create`. Only present when it won ranking.
   */
  subtitle?: { path: string; language?: string }
  /** `pipeline`: loose subtitles beside the video, in natural name order (UI alternatives). */
  looseSubtitles?: LooseSubtitleInfo[]
  /** File with nothing to process (user can drop it from the plan or pick another track). */
  skipped?: 'no-subtitle-track' | 'no-supported-track' | 'probe-failed'
  error?: string
}

export interface BatchPlan {
  kind: BatchKind
  /** Source root folder (for path mirroring) or `null`. */
  root: string | null
  items: BatchPlanItem[]
  /** Paths rejected by the validator (loose files). */
  rejected: { path: string; reason: string }[]
  /** Folder exceeded the file limit. */
  truncated: boolean
}

export interface BatchMuxPlanFile {
  path: string
  /** Relative to the batch folder (or basename only for loose files). */
  relPath: string
}

export interface BatchMuxPlanSubtitle extends BatchMuxPlanFile {
  /** Derived from filename suffix (`.pt-BR.srt`); `und` when missing. Editable in `create`. */
  language: string
}

export interface BatchMuxPlanItem {
  video: BatchMuxPlanFile
  /** 1..32, in natural order. `matchedBy`: exact stem match or season/episode match. */
  subtitles: (BatchMuxPlanSubtitle & { matchedBy: 'name' | 'episode' })[]
}

/**
 * Plan for `kind: 'mux'`. Deterministic pairing (docs/jobs.md): ambiguity is never auto-resolved
 * and is placed in `unmatched*` for the user to decide.
 */
export interface BatchMuxPlan {
  kind: 'mux'
  root: string | null
  /** Only videos with at least one matched subtitle. */
  items: BatchMuxPlanItem[]
  unmatchedVideos: BatchMuxPlanFile[]
  unmatchedSubtitles: BatchMuxPlanSubtitle[]
  rejected: { path: string; reason: string }[]
  truncated: boolean
}

/**
 * Title group in a `translate`/`pipeline` batch: the unit of context. Files in the group share
 * TMDB media and, when set, override the batch's preset, model, language, and notes. Without
 * `media`, jobs in the group carry no media context.
 */
export interface BatchGroup {
  /** Group label shown in the UI. */
  name?: string
  media?: MediaRef
  presetId?: string
  model?: string
  targetLang?: string
  notes?: string
}

export interface BatchCreateItem {
  path: string
  trackIds?: number[]
  /**
   * `pipeline` only, exclusive with `trackIds`: translate this subtitle file instead of an
   * embedded track (frozen as `externalSubtitle`, like `jobs:create`). It must sit in the same
   * folder as the video (`INVALID_INPUT` otherwise); see docs/subtitle-sources.md.
   */
  subtitle?: { path: string; language?: string }
  /** Index into `groups`. */
  group?: number
  /** Series episode when the group has `media`. */
  season?: number
  episode?: number
}

/** Item in a `mux` batch: one MKV and 1..32 external subtitles (validated and read during the job). */
export interface BatchMuxCreateItem {
  video: string
  subtitles: { path: string; language: string; name?: string; default?: boolean }[]
}

export interface BatchCreateRequest {
  kind: BatchKind
  name?: string
  /** `plan.root`, revalidated in main. */
  root: string | null
  /** `BatchMuxCreateItem` if and only if `kind: 'mux'`. */
  items: (BatchCreateItem | BatchMuxCreateItem)[]
  /** `translate`/`pipeline` only (`mux` with `groups` returns `INVALID_INPUT`). */
  groups?: BatchGroup[]
  /** Batch defaults (each falls back to app settings when omitted). */
  presetId?: string
  model?: string
  notes?: string
  targetLang?: string
  sourceLang?: string
  /** Output is always written beside each source file and overwrites existing files. */
  options?: MuxOptions & {
    /** `pipeline`. Default `mux`. */
    outputMode?: OutputMode
    /** @deprecated Use `outputMode`. */
    alsoWriteSubtitle?: boolean
    /** `pipeline`: items with `subtitle` also embed the original subtitle in the MKV. Default `false`. */
    includeSourceSubtitle?: boolean
    /** `extract`. Default: `player` for a single track per item, `track` for multiple. */
    extractNaming?: ExtractNaming
  }
  confirmBeforeTranslate?: boolean
  /** `translate`/`pipeline`: applies to all jobs in the batch. Default `use`. */
  memory?: JobMemoryMode
  /** `translate`/`pipeline`: applies to all jobs in the batch. */
  cleanup?: SubtitleCleanupOptions
}

export interface Batch {
  id: string
  /** `null`: unnamed loose files; the UI builds a label from `total`. */
  name: string | null
  kind: BatchKind
  root: string | null
  createdAt: string
  total: number
  counts: Partial<Record<JobStatus, number>>
  /** `active` while any job is non-terminal. */
  state: 'active' | 'finished'
  /** TMDB-identified works (label of each group with `media`), in group order. */
  works?: string[]
  /**
   * Aggregated preflight estimates for jobs in `awaiting-confirmation` (`cost: null` if any price
   * is dynamic). Lines sent to the LLM across multiple files in the same cache group are counted
   * once: `toTranslate` excludes duplicates, which are tracked in `repeated` (sum of per-file
   * `lines.toTranslate` equals `toTranslate + repeated`).
   */
  preflight?: {
    awaiting: number
    toTranslate: number
    repeated: number
    cost: Range | null
    approximate: boolean
  }
}

export interface Range {
  low: number
  high: number
}

/** Why a block is not sent to the LLM (`skipped` is benign; `untranslated` stays in the source language). */
export type CoverageReason =
  | 'SKIPPED_NO_LETTERS'
  | 'SKIPPED_EMPTY_BLOCK'
  | 'SKIPPED_DRAWING'
  | 'SKIPPED_FRAGMENT'
  | 'UNTRANSLATED_ORPHAN_TEXT'
  | 'UNTRANSLATED_BAD_TIMING'
  | 'UNTRANSLATED_MARKER_COLLISION'
  | 'UNTRANSLATED_KARAOKE'
  | 'UNTRANSLATED_BAD_EVENT'
  | 'UNTRANSLATED_VALIDATION_FAILED'
  | 'UNTRANSLATED_CONTENT_FILTERED'

/** Serializable mirror of the parser's `CoverageReport` (main verifies type compatibility). */
export interface CoverageEntry {
  ref: { kind: 'cue'; cueId: number } | { kind: 'block'; blockIndex: number }
  status: 'skipped' | 'untranslated'
  severity: 'info' | 'warn'
  reason: CoverageReason
  /** Used by the UI to localize the message; main never sends display text. */
  params: Readonly<Record<string, string | number>>
  location: { line: number; endLine: number; startMs?: number; endMs?: number }
  /** <= 120 chars, control characters rendered visibly. */
  excerpt: string
  outcome: 'kept-original' | 'omitted'
  /** Parser diagnostic code that caused this entry, when applicable. */
  cause?: string
  actions: readonly ('edit-raw' | 'ignore')[]
}

export interface CoverageReport {
  totals: {
    cues: number
    blocks: number
    translatable: number
    skipped: number
    untranslated: number
  }
  byReason: Readonly<Partial<Record<CoverageReason, number>>>
  /** `untranslated` first, then `skipped`; in document order. */
  entries: readonly CoverageEntry[]
  /** `entries` truncated (totals remain complete). */
  truncated: boolean
}

/** Segment of a preview cue: text, formatting tag (`{\an8}`, `<i>`), or line break. */
export interface PreflightSamplePart {
  /** `tag` only appears on legacy jobs; main now stores only text and breaks. */
  kind: 'text' | 'tag' | 'break'
  /** Control characters rendered visibly; all parts combined are at most 120 chars. */
  text: string
}

/** Actual cue among those sent to the LLM, rendered as a subtitle in cost confirmation. */
export interface PreflightSampleLine {
  cueId: number
  /** 1-based line number where the cue starts in the file. */
  line: number
  startMs: number
  parts: readonly PreflightSamplePart[]
}

export type DiagnosticSeverity = 'info' | 'warn' | 'error'

/** Serializable mirror of the parser's `Diagnostic` (main verifies type compatibility). */
export interface ParserDiagnostic {
  /** Stable code (e.g. `SRT_OVERLAP`); localized by the UI. */
  code: string
  severity: DiagnosticSeverity
  /** `auto`: repaired export fixes automatically; `report`: informational only. */
  fix: 'auto' | 'report'
  /** 1-based. */
  line: number
  /** 1-based. */
  column: number
  ref?: { kind: 'cue'; cueId: number } | { kind: 'block'; blockIndex: number }
  /** Used by the UI to localize the message; main never sends display text. */
  params?: Readonly<Record<string, string | number>>
}

/**
 * Encoding detection confidence. `certain`: deterministic (BOM or strict UTF-8); others map from
 * detector `score`: `high` >= 0.8, `medium` >= 0.5, otherwise `low`.
 */
export type EncodingConfidence = 'certain' | 'high' | 'medium' | 'low'

export interface DetectedEncoding {
  /** e.g. `utf-8`, `utf-16le`, `windows-1252`. */
  name: string
  confidence: EncodingConfidence
  /** Detector score (`0..1`); `null` when `confidence` is `certain`. */
  score: number | null
  bom: boolean
  eol: 'lf' | 'crlf' | 'cr' | 'mixed'
}

export interface SubtitleInspection {
  file: { name: string; sizeBytes: number }
  format: SubtitleTextFormat
  encoding: DetectedEncoding
  diagnostics: {
    /** Document order. Capped at `maxItems` (500); totals remain complete. */
    items: ParserDiagnostic[]
    totals: Record<DiagnosticSeverity, number>
    truncated: boolean
  }
  /** What would not be translated (no LLM failures since nothing was sent). */
  coverage: CoverageReport
}

/** Preflight estimate computed before any LLM call. */
export interface PreflightEstimate {
  model: {
    id: string
    /** USD per token; `null` = dynamic pricing. */
    pricing: { prompt: number; completion: number } | null
    catalogFetchedAt: string | null
  }
  /** Local tokenizer (o200k) differs from the model's: range widened by +/-20%. */
  approximate: boolean
  /**
   * `total`: translatable cues = `cached` + `toTranslate` + `copies`. `toTranslate`: distinct cues
   * sent to the LLM. `copies`: cues sharing a context hash with another (e.g. frame-by-frame
   * signs), resolved without a request. `skipped` (nothing to translate) and `untranslated`
   * (kept as-is) complete the file's cues (`CoverageReport.totals`); absent on older jobs.
   */
  lines: {
    total: number
    cached: number
    toTranslate: number
    copies: number
    chunks: number
    skipped?: number
    untranslated?: number
  }
  /** Job bypasses saved translations: `cached` is 0 and full cost applies. Absent on legacy jobs. */
  memory?: JobMemoryMode
  /**
   * Only for jobs with `cleanup`. `lines` counts the cleaned subtitle; original cue count is
   * `lines` + `removedCues`.
   */
  cleanup?: SubtitleCleanupReport
  tokens: { input: Range; output: Range }
  /** USD; `null` for dynamic pricing. */
  cost: Range | null
  /**
   * Free models only: expected requests (chunks + repair margin) against remaining daily quota.
   * `enough: null` = unknown quota. Does not block; forces confirmation.
   */
  freeQuota?: FreeQuotaStatus & { requests: number; enough: boolean | null }
  decision: 'auto-confirmed' | 'needs-confirmation' | 'confirmed'
  /**
   * Retry of specific cues (`jobs:retry-lines`): `lines` counts only those cues; the rest of the
   * file is untouched.
   */
  lineRetry?: true
}

/**
 * Contents of a translation job's System Prompt (identical across all chunks), recorded during
 * preflight before any LLM call.
 */
export interface PromptSummary {
  /** Exact text sent as the `system` message. */
  system: string
  /** System Prompt tokens (o200k; approximate for other model families). */
  systemTokens: number
  glossaryEntries: number
  /** Whether the preset includes style guidance (`<style>`). */
  style: boolean
  /** `<media>` block inclusion flags. */
  media: {
    tmdb: boolean
    episode: boolean
    notes: boolean
    /**
     * Set when the user requested TMDB context but it could not be fetched: `ErrorCode` reason
     * (legacy jobs store a plain sentence).
     */
    unavailable?: string
  }
}

export interface PresetImportResult {
  /** `null` if the dialog was cancelled. */
  path: string | null
  imported: Preset[]
  /** Entries not imported: invalid fields or `name-taken` with `onConflict: 'skip'`. */
  skipped: { index: number; name?: string; reason: string }[]
}

/** `code` is an `ErrorCode` (see `error-codes.ts`); typed as `string` because main is the source of truth. */
export type IpcError = { code: string; message: string }
export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: IpcError }

/** What a request would do if created now (`jobs:start-preview`). */
export interface StartPreview {
  /** Whether it would pause for cost review; `null` = only determinable later. */
  readonly needsReview: boolean | null
  /** Cues that would be sent to the LLM (`0` = all cached). */
  readonly toTranslate?: number
}

/** Request/response channels (`ipcRenderer.invoke` <-> `ipcMain.handle`). */
export interface IpcInvokeContract {
  'app:get-info': { req: void; res: AppInfo }
  /** Never rejects on network failure: returns `offline: true`. No download or install. */
  'app:check-update': { req: void; res: AppUpdateInfo }
  /** Current updater snapshot, no network (renderer reads on mount, then follows `app:update-state`). */
  'app:get-update-state': { req: void; res: AppUpdateStatus }
  /**
   * Starts download (only in `available`, else `UPDATE_NOT_READY`; `UPDATE_UNSUPPORTED` outside
   * AppImage/installer). Returns immediately with `downloading`; progress and completion arrive via `app:update-state`.
   */
  'app:download-update': { req: void; res: AppUpdateStatus }
  'app:cancel-update-download': { req: void; res: { cancelled: boolean } }
  /**
   * Only in `downloaded` (else `UPDATE_NOT_READY`). With active jobs and no `confirmJobs`, returns
   * `UPDATE_JOBS_ACTIVE`. When confirmed, aborts jobs, closes sidecars/DB, and restarts to install.
   */
  'app:install-update': { req: { confirmJobs?: boolean }; res: { installing: true } }
  /** HTTPS only for hosts in main's allowlist (TMDB, OpenRouter, GitHub, Buy Me a Coffee); else `URL_NOT_ALLOWED`. */
  'app:open-external': { req: { url: string }; res: { opened: true } }
  /**
   * Welcome wizard finished: enables automatic update checks for this session (when
   * `updates.autoCheck` and onboarding rules apply). Idempotent.
   */
  'app:onboarding-finished': { req: void; res: { acknowledged: true } }
  'sidecars:check': { req: void; res: SidecarReport }
  /** What `sidecars:install` would download; shown in UI before user confirmation. Empty = nothing to download. */
  'sidecars:plan': { req: { tools: string[] }; res: SidecarDownloadPlan }
  /** Called only after user confirmation in the UI (`sidecars:plan`). */
  'sidecars:install': { req: { tools: string[] }; res: SidecarInstallResult }
  'sidecars:cancel': { req: void; res: { cancelled: boolean } }
  'memory:stats': { req: void; res: MemoryStats }
  /** Rejected with `MEMORY_BUSY` while any job is active. */
  'memory:prune': { req: { olderThanDays: MemoryPruneScope }; res: MemoryPruneResult }
  /** Write-only: key never returns to renderer. Validated via `GET /key` first (`LLM_AUTH`). */
  'settings:set-api-key': { req: { apiKey: string }; res: ApiKeyStatus }
  'settings:clear-api-key': { req: void; res: ApiKeyStatus }
  /** Validated against TMDB (`GET /configuration`) before storing in the vault: `TMDB_AUTH` if rejected. */
  'settings:set-tmdb-key': { req: { key: string }; res: TmdbKeyStatus }
  'settings:clear-tmdb-key': { req: void; res: TmdbKeyStatus }
  'settings:tmdb-key-status': { req: void; res: TmdbKeyStatus }
  'settings:set-opensubtitles-key': { req: { key: string }; res: OpenSubtitlesStatus }
  'settings:clear-opensubtitles-key': { req: void; res: OpenSubtitlesStatus }
  'settings:opensubtitles-status': { req: void; res: OpenSubtitlesStatus }
  'settings:opensubtitles-login': {
    req: { username: string; password: string }
    res: OpenSubtitlesStatus
  }
  'settings:opensubtitles-logout': { req: void; res: OpenSubtitlesStatus }
  'subtitles:search': { req: SubtitleSearchRequest; res: SubtitleSearchResponse }
  'subtitles:download': { req: { fileId: number }; res: SubtitleDownload }
  /** Uses only the filename (nothing is read from disk). */
  'media:identify': { req: { name: string }; res: MediaIdentification }
  'media:search': { req: { query: string }; res: MediaSearchResult[] }
  'media:lookup': {
    req: { ref: MediaRef; season?: number; episode?: number }
    res: MediaContextLookup
  }
  'media:find-by-tvdb': { req: { tvdbId: number }; res: MediaSearchResult | null }
  'settings:api-key-status': { req: void; res: ApiKeyStatus }
  'settings:dashboard-key-status': { req: void; res: DashboardKeyStatus }
  /** Generates or replaces the read-only dashboard API key; returns the plain key once. */
  'settings:rotate-dashboard-key': { req: void; res: GeneratedDashboardKey }
  'settings:clear-dashboard-key': { req: void; res: DashboardKeyStatus }
  'settings:get': { req: void; res: PublicSettings }
  /** Partial patch, validated per key; enforces favorites/languages rules (`SETTINGS_CONFLICT`). */
  'settings:update': { req: Partial<PublicSettings>; res: PublicSettings }
  /** Restores keys to factory defaults under the same validation rules as `settings:update`. */
  'settings:reset': { req: { keys: (keyof PublicSettings)[] }; res: PublicSettings }
  /** Latest entries (oldest first) across all rotated log files. */
  'logs:tail': { req: LogTailQuery; res: LogTailResult }
  /** Toggles `logs:entry` streaming (only while the logs screen is open). */
  'logs:watch': { req: { on: boolean }; res: { watching: boolean } }
  'logs:open-folder': { req: void; res: { opened: boolean } }
  /**
   * Native save dialog; home path becomes `~` and secrets are scrubbed. `null` = cancelled.
   * With `jobId`, exports only lines for that job.
   */
  'logs:export': { req: LogExportQuery | void; res: { path: string | null } }
  /** Renderer error written to the log (`renderer` scope), rate-limited. */
  'logs:report': { req: RendererErrorReport; res: { accepted: boolean } }
  /** Built-ins first, then custom presets. */
  'presets:list': { req: void; res: Preset[] }
  'presets:create': { req: PresetInput; res: Preset }
  /** `PRESET_READ_ONLY` for built-ins. */
  'presets:update': { req: { id: string; preset: PresetInput }; res: Preset }
  /** Editable copy (from built-in or custom); default name `"<name> (copy)"`. */
  'presets:duplicate': { req: { id: string; name?: string }; res: Preset }
  /** `PRESET_READ_ONLY` for built-ins; `PRESET_IN_USE` while referenced by a non-terminal job. */
  'presets:delete': { req: { id: string }; res: { deleted: true } }
  /** Native save dialog; `path: null` if cancelled. Built-ins can also be exported. */
  'presets:export': { req: { ids: string[] }; res: { path: string | null; count: number } }
  /** Native open dialog (.json); always creates new custom presets. */
  'presets:import': {
    req: { onConflict?: 'rename' | 'skip' }
    res: PresetImportResult
  }
  'models:list': { req: { force?: boolean }; res: ModelList }
  /** Daily quota for `:free` models (`GET /key`, cached 30s; overridable in Settings). */
  'models:free-quota': { req: void; res: FreeQuotaStatus }
  /** Subtitle tracks of a video file (path revalidated in main). */
  'media:probe': {
    /** `targetLang` marks `<base>.<targetLang>.<ext>` (the name the app writes) as `bakasubOutput`. */
    req: { path: string; targetLang?: string }
    res: MediaProbe
  }
  /** Native dialog; paths are pre-validated. `[]` if cancelled. */
  'dialog:open-files': {
    req: { kind: OpenDialogKind; multiple?: boolean }
    res: { paths: string[] }
  }
  /** Returns the queued job immediately; execution runs asynchronously (`jobs:progress`). */
  'jobs:create': { req: JobCreateRequest; res: Job }
  /**
   * Checks whether creating this request now would pause for cost review, without creating a job
   * or calling the LLM (reads source and Job Memory). `null` when only determinable later
   * (embedded video track) or on failure.
   */
  'jobs:start-preview': { req: JobCreateRequest; res: StartPreview }
  'jobs:list': { req: void; res: Job[] }
  'jobs:get': { req: { id: string }; res: Job }
  'jobs:cancel': { req: { id: string }; res: Job }
  /**
   * Omitting `memory` keeps the job's original choice. Changing it reruns preflight and
   * translation (discarding those artifacts); `translate`/`pipeline` only.
   */
  'jobs:retry': { req: { id: string; memory?: JobMemoryMode }; res: Job }
  /**
   * Retries only untranslated cues of a `completed-with-warnings` job (`translate`/`pipeline`).
   * Re-queues, estimates only those cues, pauses for confirmation (model may be changed), then
   * replaces outputs in place. Omitting `model` reuses the job's model. Missing saved translation
   * (> 7 days) -> `JOB_INVALID_STATE`; archived job -> `JOB_ARCHIVED`.
   */
  'jobs:retry-lines': { req: { id: string; model?: string }; res: Job }
  /**
   * Completed job: creates a new job with the same settings that skips cache and overwrites the
   * previous outputs in place. Goes through cost review like any job.
   */
  'jobs:retranslate': { req: { id: string }; res: Job }
  /**
   * Removes a terminal job from the Queue (`JOB_INVALID_STATE` otherwise): deletes its workdir
   * and archives the row (cost, model, warnings, and coverage remain; hidden from `jobs:list`).
   * Idempotent.
   */
  'jobs:remove': { req: { id: string }; res: { removed: true } }
  /** Archives all completed/cancelled jobs (failed and interrupted remain). */
  'jobs:clear-completed': { req: void; res: { removed: string[] } }
  /**
   * Paginated history: terminal jobs (archived or still in Queue), newest first.
   * `query` scans only the 2,000 most recent matches of the other filters (no full table scan).
   */
  'jobs:history': { req: JobHistoryRequest; res: JobHistoryPage }
  /**
   * Permanently deletes a terminal job by ID, or archived jobs older than `olderThanDays`. Also
   * cleans any leftover workdir. Active job -> `JOB_INVALID_STATE`; unknown ID -> `JOB_NOT_FOUND`.
   * Excluded from `/api/v1/stats`.
   */
  'jobs:purge': { req: JobPurgeRequest; res: JobPurgeResult }
  /** `awaiting-confirmation` -> queued; resumes at translation without re-extracting or re-estimating. */
  'jobs:confirm': { req: { id: string }; res: Job }
  /**
   * Changes `memory` on an `awaiting-confirmation` job: reruns preflight only (re-queues and
   * pauses again for confirmation even if below the auto-confirm threshold).
   */
  'jobs:set-memory': { req: { id: string; memory: JobMemoryMode }; res: Job }
  /**
   * Changes the model on an `awaiting-confirmation` job (rest of the frozen preset is unchanged):
   * reruns preflight only, same as `jobs:set-memory`.
   */
  'jobs:set-model': { req: { id: string; model: string }; res: Job }
  /** Hides term-consistency suggestions for this terminal job (does not modify the preset). */
  'jobs:dismiss-consistency': { req: { id: string }; res: Job }
  /**
   * Reveals the job's recorded outputs in the OS file manager (one file per folder). Paths never
   * come from the renderer. `missing`: outputs that no longer exist (deleted or moved).
   */
  'jobs:reveal': { req: { id: string }; res: { revealed: string[]; missing: string[] } }
  /**
   * Inspects a subtitle file (.srt/.ass/.ssa/.vtt) with no LLM cost and no job creation: parser
   * diagnostics, coverage, and detected encoding. Path revalidated in main.
   */
  'files:inspect': { req: { path: string }; res: SubtitleInspection }
  /** Estimate and full coverage (what will not be translated, where, and why). */
  'jobs:preflight': {
    req: { id: string }
    res: {
      estimate: PreflightEstimate
      coverage: CoverageReport
      prompt?: PromptSummary
      /** Absent on jobs created before this field and when nothing is sent to the LLM. */
      sample?: PreflightSampleLine[]
    } | null
  }
  /** Readable input folder for a batch. `null` if cancelled. */
  'dialog:open-folder': { req: void; res: { path: string | null } }
  /** Scans, probes, and pre-selects tracks without creating any jobs. */
  'batches:plan': { req: BatchPlanRequest | BatchMuxPlanRequest; res: BatchPlan | BatchMuxPlan }
  /** Creates the batch and all its jobs in one transaction (any invalid item rejects the whole batch). */
  'batches:create': { req: BatchCreateRequest; res: Batch }
  'batches:list': { req: void; res: Batch[] }
  'batches:get': { req: { id: string }; res: Batch }
  'batches:jobs': { req: { id: string }; res: Job[] }
  'batches:cancel': { req: { id: string }; res: Batch }
  /** Only batches with no active jobs; also removes their jobs. */
  'batches:remove': { req: { id: string }; res: { removed: true } }
  /** Confirms all jobs in the batch currently in `awaiting-confirmation`. */
  'batches:confirm': { req: { id: string }; res: Batch }
  /**
   * Re-queues only failed or interrupted jobs in the batch (same batch and spec, resuming from
   * where each stopped). Completed and cancelled jobs are untouched.
   */
  'batches:retry-failed': { req: { id: string }; res: Batch }
  'integrations:list': { req: void; res: IntegrationsMap }
  'integrations:get': { req: { id: IntegrationId }; res: IntegrationState }
  'integrations:set': { req: IntegrationSetRequest; res: IntegrationState }
  'integrations:clear-key': { req: { id: IntegrationId }; res: IntegrationState }
  'integrations:jellyfin-test': { req: JellyfinTestRequest | void; res: JellyfinServerInfo }
  'integrations:jellyfin-folders': { req: void; res: JellyfinLibraryFolder[] }
  'integrations:jellyfin-refresh': { req: void; res: { refreshed: true } }
  'integrations:bazarr-test': { req: BazarrTestRequest | void; res: BazarrServerInfo }
  'integrations:sonarr-test': { req: SonarrTestRequest | void; res: SonarrServerInfo }
  'integrations:sonarr-folders': { req: SonarrTestRequest | void; res: ArrRootFolder[] }
  'integrations:sonarr-tags': { req: SonarrTestRequest | void; res: ArrTag[] }
  'integrations:radarr-test': { req: RadarrTestRequest | void; res: RadarrServerInfo }
  'integrations:radarr-folders': { req: RadarrTestRequest | void; res: ArrRootFolder[] }
  'integrations:radarr-tags': { req: RadarrTestRequest | void; res: ArrTag[] }
  'integrations:last-attempt': { req: { id: IntegrationId }; res: IntegrationNotifyAttempt | null }
  'library:sonarr-series': {
    req: SonarrLibraryListRequest | void
    res: SonarrLibraryListResponse
  }
  'library:sonarr-series-detail': {
    req: { seriesId: number; targetLang?: string; refresh?: boolean }
    res: SonarrSeriesDetail
  }
  'library:sonarr-prioritize': { req: { seriesIds: number[] }; res: { queued: number } }
  'library:radarr-movies': {
    req: RadarrLibraryListRequest | void
    res: RadarrLibraryListResponse
  }
  'library:radarr-movie-detail': {
    req: { movieId: number; targetLang?: string; refresh?: boolean }
    res: RadarrMovieDetail
  }
  'library:radarr-prioritize': { req: { movieIds: number[] }; res: { queued: number } }
}

/** Navigation destination when clicking a native notification (`app:navigate` event). */
export type NavigationTarget =
  { kind: 'job'; id: string } | { kind: 'batch'; id: string } | { kind: 'settings'; tab: 'about' }

/** Push channels (main -> renderer). Payload typed per channel. */
export interface IpcEventContract {
  'sidecars:progress': SidecarProgress
  /** A tool became unavailable; the cached sidecar report is stale. */
  'sidecars:changed': null
  /** Emitted on every updater transition; `downloading` is throttled to 250 ms. */
  'app:update-state': AppUpdateStatus
  /** Throttled to 250 ms per job; status transitions are emitted immediately. */
  'jobs:progress': JobProgressEvent
  /** Batched every 250 ms, only while `logs:watch` is enabled. */
  'logs:entry': LogEntry[]
  /** Native notification clicked: window is already shown/focused; renderer navigates. */
  'app:navigate': NavigationTarget
  /** Result of the latest post-job notification sent to an integration. */
  'integrations:attempt': { id: IntegrationId; attempt: IntegrationNotifyAttempt }
  /** Notifies the UI when Sonarr/Radarr coverage or subtitle discovery updates/invalidates. */
  'library:coverage-updated': LibraryCoverageUpdatedEvent
}

export type InvokeChannel = keyof IpcInvokeContract
export type EventChannel = keyof IpcEventContract

/** Runtime allowlists — preload exposes only the channels listed here. */
export const INVOKE_CHANNELS = [
  'app:get-info',
  'app:check-update',
  'app:get-update-state',
  'app:download-update',
  'app:cancel-update-download',
  'app:install-update',
  'app:open-external',
  'app:onboarding-finished',
  'sidecars:check',
  'sidecars:plan',
  'sidecars:install',
  'sidecars:cancel',
  'memory:stats',
  'memory:prune',
  'settings:set-api-key',
  'settings:clear-api-key',
  'settings:set-tmdb-key',
  'settings:clear-tmdb-key',
  'settings:tmdb-key-status',
  'settings:set-opensubtitles-key',
  'settings:clear-opensubtitles-key',
  'settings:opensubtitles-status',
  'settings:opensubtitles-login',
  'settings:opensubtitles-logout',
  'subtitles:search',
  'subtitles:download',
  'media:identify',
  'media:search',
  'media:lookup',
  'media:find-by-tvdb',
  'settings:api-key-status',
  'settings:dashboard-key-status',
  'settings:rotate-dashboard-key',
  'settings:clear-dashboard-key',
  'settings:get',
  'settings:update',
  'settings:reset',
  'logs:tail',
  'logs:watch',
  'logs:open-folder',
  'logs:export',
  'logs:report',
  'presets:list',
  'presets:create',
  'presets:update',
  'presets:duplicate',
  'presets:delete',
  'presets:export',
  'presets:import',
  'models:list',
  'models:free-quota',
  'media:probe',
  'dialog:open-files',
  'jobs:create',
  'jobs:start-preview',
  'jobs:list',
  'jobs:get',
  'jobs:cancel',
  'jobs:retry',
  'jobs:retry-lines',
  'jobs:retranslate',
  'jobs:set-memory',
  'jobs:set-model',
  'jobs:remove',
  'jobs:clear-completed',
  'jobs:history',
  'jobs:purge',
  'dialog:open-folder',
  'batches:plan',
  'batches:create',
  'batches:list',
  'batches:get',
  'batches:jobs',
  'batches:cancel',
  'batches:remove',
  'batches:confirm',
  'batches:retry-failed',
  'jobs:confirm',
  'jobs:dismiss-consistency',
  'jobs:reveal',
  'jobs:preflight',
  'files:inspect',
  'integrations:list',
  'integrations:get',
  'integrations:set',
  'integrations:clear-key',
  'integrations:jellyfin-test',
  'integrations:jellyfin-folders',
  'integrations:jellyfin-refresh',
  'integrations:bazarr-test',
  'integrations:sonarr-test',
  'integrations:sonarr-folders',
  'integrations:sonarr-tags',
  'integrations:radarr-test',
  'integrations:radarr-folders',
  'integrations:radarr-tags',
  'integrations:last-attempt',
  'library:sonarr-series',
  'library:sonarr-series-detail',
  'library:sonarr-prioritize',
  'library:radarr-movies',
  'library:radarr-movie-detail',
  'library:radarr-prioritize'
] as const satisfies readonly InvokeChannel[]
export const EVENT_CHANNELS = [
  'sidecars:progress',
  'sidecars:changed',
  'app:update-state',
  'jobs:progress',
  'logs:entry',
  'app:navigate',
  'integrations:attempt',
  'library:coverage-updated'
] as const satisfies readonly EventChannel[]

/** Typed surface of `window.api`. */
export interface BakaSubApi {
  app: {
    getInfo(): Promise<IpcResult<AppInfo>>
    checkUpdate(): Promise<IpcResult<AppUpdateInfo>>
    getUpdateState(): Promise<IpcResult<AppUpdateStatus>>
    downloadUpdate(): Promise<IpcResult<AppUpdateStatus>>
    cancelUpdateDownload(): Promise<IpcResult<{ cancelled: boolean }>>
    installUpdate(opts?: { confirmJobs?: boolean }): Promise<IpcResult<{ installing: true }>>
    openExternal(url: string): Promise<IpcResult<{ opened: true }>>
    onboardingFinished(): Promise<IpcResult<{ acknowledged: true }>>
  }
  sidecars: {
    check(): Promise<IpcResult<SidecarReport>>
    plan(tools: string[]): Promise<IpcResult<SidecarDownloadPlan>>
    install(tools: string[]): Promise<IpcResult<SidecarInstallResult>>
    cancel(): Promise<IpcResult<{ cancelled: boolean }>>
  }
  memory: {
    stats(): Promise<IpcResult<MemoryStats>>
    prune(olderThanDays: MemoryPruneScope): Promise<IpcResult<MemoryPruneResult>>
  }
  settings: {
    setApiKey(apiKey: string): Promise<IpcResult<ApiKeyStatus>>
    clearApiKey(): Promise<IpcResult<ApiKeyStatus>>
    apiKeyStatus(): Promise<IpcResult<ApiKeyStatus>>
    dashboardKeyStatus(): Promise<IpcResult<DashboardKeyStatus>>
    rotateDashboardKey(): Promise<IpcResult<GeneratedDashboardKey>>
    clearDashboardKey(): Promise<IpcResult<DashboardKeyStatus>>
    setTmdbKey(key: string): Promise<IpcResult<TmdbKeyStatus>>
    clearTmdbKey(): Promise<IpcResult<TmdbKeyStatus>>
    tmdbKeyStatus(): Promise<IpcResult<TmdbKeyStatus>>
    setOpenSubtitlesKey(key: string): Promise<IpcResult<OpenSubtitlesStatus>>
    clearOpenSubtitlesKey(): Promise<IpcResult<OpenSubtitlesStatus>>
    openSubtitlesStatus(): Promise<IpcResult<OpenSubtitlesStatus>>
    openSubtitlesLogin(username: string, password: string): Promise<IpcResult<OpenSubtitlesStatus>>
    openSubtitlesLogout(): Promise<IpcResult<OpenSubtitlesStatus>>
    get(): Promise<IpcResult<PublicSettings>>
    update(patch: Partial<PublicSettings>): Promise<IpcResult<PublicSettings>>
    reset(keys: (keyof PublicSettings)[]): Promise<IpcResult<PublicSettings>>
  }
  logs: {
    tail(query?: LogTailQuery): Promise<IpcResult<LogTailResult>>
    watch(on: boolean): Promise<IpcResult<{ watching: boolean }>>
    openFolder(): Promise<IpcResult<{ opened: boolean }>>
    export(query?: LogExportQuery): Promise<IpcResult<{ path: string | null }>>
    report(report: RendererErrorReport): Promise<IpcResult<{ accepted: boolean }>>
  }
  presets: {
    list(): Promise<IpcResult<Preset[]>>
    create(preset: PresetInput): Promise<IpcResult<Preset>>
    update(id: string, preset: PresetInput): Promise<IpcResult<Preset>>
    duplicate(id: string, name?: string): Promise<IpcResult<Preset>>
    delete(id: string): Promise<IpcResult<{ deleted: true }>>
    export(ids: string[]): Promise<IpcResult<{ path: string | null; count: number }>>
    import(onConflict?: 'rename' | 'skip'): Promise<IpcResult<PresetImportResult>>
  }
  models: {
    list(force?: boolean): Promise<IpcResult<ModelList>>
    freeQuota(): Promise<IpcResult<FreeQuotaStatus>>
  }
  media: {
    probe(path: string, targetLang?: string): Promise<IpcResult<MediaProbe>>
    identify(name: string): Promise<IpcResult<MediaIdentification>>
    search(query: string): Promise<IpcResult<MediaSearchResult[]>>
    lookup(
      ref: MediaRef,
      episode?: { season: number; episode: number }
    ): Promise<IpcResult<MediaContextLookup>>
    findByTvdb(tvdbId: number): Promise<IpcResult<MediaSearchResult | null>>
  }
  dialog: {
    openFiles(kind: OpenDialogKind, multiple?: boolean): Promise<IpcResult<{ paths: string[] }>>
    openFolder(): Promise<IpcResult<{ path: string | null }>>
  }
  batches: {
    plan(request: BatchMuxPlanRequest): Promise<IpcResult<BatchMuxPlan>>
    plan(request: BatchPlanRequest): Promise<IpcResult<BatchPlan>>
    create(request: BatchCreateRequest): Promise<IpcResult<Batch>>
    list(): Promise<IpcResult<Batch[]>>
    get(id: string): Promise<IpcResult<Batch>>
    jobs(id: string): Promise<IpcResult<Job[]>>
    cancel(id: string): Promise<IpcResult<Batch>>
    remove(id: string): Promise<IpcResult<{ removed: true }>>
    confirm(id: string): Promise<IpcResult<Batch>>
    retryFailed(id: string): Promise<IpcResult<Batch>>
  }
  jobs: {
    create(request: JobCreateRequest): Promise<IpcResult<Job>>
    startPreview(request: JobCreateRequest): Promise<IpcResult<StartPreview>>
    list(): Promise<IpcResult<Job[]>>
    get(id: string): Promise<IpcResult<Job>>
    cancel(id: string): Promise<IpcResult<Job>>
    retry(id: string, memory?: JobMemoryMode): Promise<IpcResult<Job>>
    retryLines(id: string, model?: string): Promise<IpcResult<Job>>
    retranslate(id: string): Promise<IpcResult<Job>>
    remove(id: string): Promise<IpcResult<{ removed: true }>>
    clearCompleted(): Promise<IpcResult<{ removed: string[] }>>
    history(request: JobHistoryRequest): Promise<IpcResult<JobHistoryPage>>
    purge(request: JobPurgeRequest): Promise<IpcResult<JobPurgeResult>>
    confirm(id: string): Promise<IpcResult<Job>>
    setMemory(id: string, memory: JobMemoryMode): Promise<IpcResult<Job>>
    setModel(id: string, model: string): Promise<IpcResult<Job>>
    dismissConsistency(id: string): Promise<IpcResult<Job>>
    reveal(id: string): Promise<IpcResult<{ revealed: string[]; missing: string[] }>>
    preflight(id: string): Promise<
      IpcResult<{
        estimate: PreflightEstimate
        coverage: CoverageReport
        prompt?: PromptSummary
        sample?: PreflightSampleLine[]
      } | null>
    >
  }
  subtitles: {
    search(request: SubtitleSearchRequest): Promise<IpcResult<SubtitleSearchResponse>>
    download(fileId: number): Promise<IpcResult<SubtitleDownload>>
  }
  integrations: {
    list(): Promise<IpcResult<IntegrationsMap>>
    get(id: IntegrationId): Promise<IpcResult<IntegrationState>>
    set(input: IntegrationSetRequest): Promise<IpcResult<IntegrationState>>
    clearKey(id: IntegrationId): Promise<IpcResult<IntegrationState>>
    jellyfinTest(input?: JellyfinTestRequest): Promise<IpcResult<JellyfinServerInfo>>
    jellyfinFolders(): Promise<IpcResult<JellyfinLibraryFolder[]>>
    jellyfinRefresh(): Promise<IpcResult<{ refreshed: true }>>
    bazarrTest(input?: BazarrTestRequest): Promise<IpcResult<BazarrServerInfo>>
    sonarrTest(input?: SonarrTestRequest): Promise<IpcResult<SonarrServerInfo>>
    sonarrFolders(input?: SonarrTestRequest): Promise<IpcResult<ArrRootFolder[]>>
    sonarrTags(input?: SonarrTestRequest): Promise<IpcResult<ArrTag[]>>
    radarrTest(input?: RadarrTestRequest): Promise<IpcResult<RadarrServerInfo>>
    radarrFolders(input?: RadarrTestRequest): Promise<IpcResult<ArrRootFolder[]>>
    radarrTags(input?: RadarrTestRequest): Promise<IpcResult<ArrTag[]>>
    lastAttempt(id: IntegrationId): Promise<IpcResult<IntegrationNotifyAttempt | null>>
  }
  library: {
    sonarrSeries(input?: SonarrLibraryListRequest): Promise<IpcResult<SonarrLibraryListResponse>>
    sonarrSeriesDetail(input: {
      seriesId: number
      targetLang?: string
      refresh?: boolean
    }): Promise<IpcResult<SonarrSeriesDetail>>
    sonarrPrioritize(seriesIds: number[]): Promise<IpcResult<{ queued: number }>>
    radarrMovies(input?: RadarrLibraryListRequest): Promise<IpcResult<RadarrLibraryListResponse>>
    radarrMovieDetail(input: {
      movieId: number
      targetLang?: string
      refresh?: boolean
    }): Promise<IpcResult<RadarrMovieDetail>>
    radarrPrioritize(movieIds: number[]): Promise<IpcResult<{ queued: number }>>
  }
  files: {
    inspect(path: string): Promise<IpcResult<SubtitleInspection>>
    /** Drag & drop: resolves the real path of a `File` (`webUtils.getPathForFile`). Revalidated in main. */
    pathFor(file: File): string
  }
  events: {
    on<C extends EventChannel>(
      channel: C,
      listener: (payload: IpcEventContract[C]) => void
    ): () => void
  }
}
