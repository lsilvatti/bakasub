/**
 * Contrato IPC único (fonte da verdade) compartilhado entre main, preload e renderer.
 * Não importar zod/electron aqui: o preload roda em sandbox e só pode `require('electron')`.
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
 * Estados do auto-update (ver docs/release.md). `unsupported`: dev, `linux-unpacked`, AppImage
 * sem `APPIMAGE` ou plataforma sem updater; use `fallbackUrl` para a página da release.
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

/** Retrato completo do updater; também é o payload do evento push `app:update-state`. */
export interface AppUpdateStatus {
  state: AppUpdateState
  /** Versão em execução. */
  current: string
  /** Versão publicada mais recente (a partir de `available`). */
  latest?: string
  /** ISO 8601 da release. */
  publishedAt?: string
  /** Notas da release (HTML vindo do GitHub, não confiável: sanitize antes de renderizar). */
  notes?: string
  /** Bytes do download. */
  size?: number
  /** Só em `downloading`. */
  progress?: AppUpdateProgress
  /** Só em `error`. */
  error?: IpcError
  /** `error` causado por rede/HTTP: o app segue normalmente. */
  offline?: boolean
  /** Só em `unsupported`: página da release (passa em `isAllowedExternalUrl`). */
  fallbackUrl?: string
}

export interface AppUpdateInfo {
  current: string
  latest: string
  updateAvailable: boolean
  /** Data da release (ISO 8601); vazio quando desconhecida. */
  publishedAt: string
  /** true quando a checagem falhou por rede/HTTP. */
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
  /** false: nunca bloqueia `ready`, não é oferecida para download nem gera aviso. */
  required: boolean
  /** Versão fixada para a cópia baixada (manifesto). */
  requiredVersion: string
  installedVersion: string | null
  /** Origem da cópia em uso; `null` quando não há nenhuma. */
  source: SidecarSource | null
  state: SidecarState
  /** Caminho absoluto do executável quando instalado e íntegro. */
  path: string | null
  lost: SidecarLoss | null
}

export interface SidecarReport {
  checkedAt: string
  manifestUpdatedAt: string
  offline: boolean
  installDir: string
  tools: SidecarToolStatus[]
  /** true quando todas as ferramentas obrigatórias estão `ok`. */
  ready: boolean
}

/** Unidade (artefato) que falhou; as demais seguem instaladas. */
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
  /** Ferramentas servidas pelo mesmo artefato, ex.: "mkvextract+mkvmerge". */
  archive: string
  phase: SidecarPhase
  received: number
  total: number | null
}

export interface MemoryStats {
  rows: number
  /** Bytes em disco da tabela e índices do Job Memory. */
  bytes: number
  /** ISO 8601 do `last_used_at` mais antigo; `null` com o cache vazio. */
  oldestUsedAt: string | null
}

/** "Não usado há mais de N dias", ou limpar tudo. */
export type MemoryPruneScope = 1 | 3 | 7 | 30 | 'all'

export interface MemoryPruneResult {
  deleted: number
  /** Estado depois do prune (o tamanho em disco já reflete o `incremental_vacuum`). */
  stats: MemoryStats
}

/**
 * Configurações que o renderer pode ler e alterar (`settings:get`/`settings:update`).
 * Chaves internas (ex.: `models.cache`) nunca aparecem aqui.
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
  /** Checagem silenciosa de atualização ~30 s após o boot. Nunca baixa nem instala sozinha. */
  'updates.autoCheck': boolean
  /** Notificações nativas do SO (só com a janela sem foco). Geral: desligado cala as categorias. */
  'notifications.enabled': boolean
  /** Job avulso concluído / com avisos / falhou / aguardando confirmação. */
  'notifications.job': boolean
  /** Batch concluído ou aguardando confirmação (uma notificação agregada por batch). */
  'notifications.batch': boolean
  /** Nova versão disponível. */
  'notifications.update': boolean
  /** O convite para pôr a chave do TMDB, mostrado depois da primeira tradução, foi dispensado. */
  'tmdb.inviteDismissed': boolean
  /** Telas sem arte própria mostram, apagada, a arte de uma obra da fila (sorteada por sessão). */
  'ui.historyBackdrop': boolean
  /** `null` = idioma do sistema (`navigator.language`). */
  'ui.language': AppLanguage | null
  /** Último modo de saída escolhido ao traduzir um vídeo; a UI começa por ele. */
  'output.mode': OutputMode
  /** Última nomeação escolhida ao extrair legendas. */
  'output.extractNaming': ExtractNaming
  /** Última limpeza escolhida ao traduzir; a UI começa por ela. */
  'translation.cleanup': SubtitleCleanupOptions
  /** Avançado (Settings → Advanced). Ver docs/rate-limits.md. */
  'llm.rateLimit.freeRpm': number
  'llm.rateLimit.paidRpm': number | null
  'llm.rateLimit.freeTier': FreeTierSetting
  'llm.retry.maxThrottled': number
  'llm.retry.maxTransient': number
  'llm.retry.baseDelayMs': number
  'llm.retry.maxDelayMs': number
  'llm.retry.chunkRounds': number
  /** Lanes paralelas por arquivo (1 = sequencial). */
  'llm.concurrency.perJob': number
  /** Teto global de requisições em voo (todos os jobs), por faixa. */
  'llm.concurrency.paidMaxInFlight': number
  'llm.concurrency.freeMaxInFlight': number
}

/**
 * Faixas recomendadas das settings de concorrência. Fora delas a UI avisa (sem bloquear); os
 * limites rígidos ficam no schema do main.
 */
export const CONCURRENCY_RECOMMENDED = {
  'llm.concurrency.perJob': { min: 2, max: 4 },
  'llm.concurrency.paidMaxInFlight': { min: 4, max: 12 },
  'llm.concurrency.freeMaxInFlight': { min: 2, max: 3 }
} as const satisfies Partial<Record<keyof PublicSettings, { min: number; max: number }>>

/** Idiomas da interface (os guias seguem o mesmo idioma). */
export const APP_LANGUAGES = ['en', 'pt-BR'] as const
export type AppLanguage = (typeof APP_LANGUAGES)[number]

export type FreeTierSetting = 'auto' | 'under-10' | 'over-10'

/** Cota diária de modelos `:free` no OpenRouter (zera 00:00 UTC). */
export interface FreeQuotaStatus {
  /** `unknown`: `GET /key` não respondeu (sem key, offline); assume-se 50/dia. */
  tier: 'under-10' | 'over-10' | 'unknown'
  /** `override`: fixado em Settings (`llm.rateLimit.freeTier`). */
  source: 'auto' | 'override'
  limit: number
  used: number | null
  remaining: number | null
}

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

/** Uma linha do log (arquivo JSON por linha), já sem segredos. */
export interface LogEntry {
  /** ISO 8601 (linhas antigas, em texto puro, trazem o horário como estava). */
  time: string
  level: LogLevel
  /** `app`, `db`, `ipc`, `sidecar`, `llm`, `jobs`, `renderer`… */
  scope: string
  msg: string
  /** Presente em tudo que foi logado durante a execução de um job. */
  jobId?: string
  /** Erro (código + stack), stderr de ferramentas, corpo de resposta HTTP… */
  detail?: string
}

export interface LogTailQuery {
  /** 1..2000, padrão 500. */
  limit?: number
  minLevel?: LogLevel
  scopes?: string[]
  jobId?: string
}

/** Resposta de `logs:tail`. */
export interface LogTailResult {
  /** Mais antigas primeiro. */
  entries: LogEntry[]
  /**
   * Só com `jobId`: os arquivos de log ainda cobrem desde o início do job. `false` = linhas
   * antigas já foram descartadas pela rotação (a UI cai no `result.logExcerpt`). `null` = sem
   * `jobId` ou job desconhecido.
   */
  complete: boolean | null
}

/** Escopo de `logs:export`: sem `jobId`, todos os arquivos; com, só as linhas dessa tarefa. */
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

/** Contexto de mídia (TMDB). `series` = TV no TMDB. */
export type MediaKind = 'movie' | 'series'

export interface MediaRef {
  provider: 'tmdb'
  id: number
  kind: MediaKind
}

/** URLs de arte são `bakasub-media://…`: o Main baixa e guarda em cache; o renderer nunca vai à rede. */
export interface MediaSearchResult extends MediaRef {
  title: string
  originalTitle?: string
  year?: number
  posterUrl?: string
}

export interface MediaDetails extends MediaSearchResult {
  genres: string[]
  /** Ids de gênero do TMDB (16 = Animation, 99 = Documentary): estáveis, ao contrário dos nomes. */
  genreIds?: number[]
  /** ISO 639-1 do TMDB (`ja`). */
  originalLanguage?: string
  /** ISO 3166-1 (`JP`); séries trazem `origin_country`, filmes `production_countries`. */
  originCountries?: string[]
  /** Minutos (filme) ou duração típica do episódio (série). */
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

/** O que o nome do arquivo diz sobre a mídia (parser de release). */
export interface ReleaseNameInfo {
  title: string
  year?: number
  season?: number
  episode?: number
  /** Numeração absoluta de anime (`Show - 28`): o usuário converte em temporada/episódio. */
  absoluteEpisode?: number
}

/**
 * Resultado da identificação automática. `matched` só quando o título (e o ano, se o nome tiver)
 * batem; senão `not-found` e o usuário busca. `no-key`: sem chave do TMDB (recurso opcional).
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
   * `ErrorCode` do `/login` quando a conta salva não entrou e a busca rodou anônima:
   * `OPENSUBTITLES_AUTH` = usuário ou senha recusados (entrar de novo); outro código = falha
   * passageira. Ausente = sem conta salva ou login aceito.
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
  /** `os`: protegida pelo cofre do sistema; `none`: sem keyring disponível (a UI deve avisar). */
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

/** Rótulo livre ("Anime", "Sitcom"…); só informativo, não entra no prompt. */
export type MediaType = string

/**
 * Preset de tradução: só ESTILO (prompt, temperatura, glossário, tipo de mídia). Modelo e idioma
 * de destino são escolhidos por job (padrões nas configurações). Os embutidos (`builtin: true`,
 * ids `builtin:*`) são imutáveis; os personalizados são criados do zero ou copiados (`copiedFrom`).
 */
export interface Preset {
  id: string
  builtin: boolean
  name: string
  mediaType: MediaType
  temperature: number
  /** Orientação de estilo para o tipo de mídia (vai no System Prompt, antes das regras fixas). */
  prompt: string
  glossary: GlossaryEntry[]
  copiedFrom: string | null
  /** `null` nos embutidos. */
  createdAt: string | null
}

export type PresetInput = Pick<Preset, 'name' | 'mediaType' | 'temperature' | 'prompt' | 'glossary'>

/** Formatos de legenda em texto que o app lê, traduz e grava (a extensão do arquivo é o id). */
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
  /** Reservado para o preflight (inativo nesta versão). */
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
  /** A faixa nova vira `default` e as legendas originais perdem o `default`. Padrão `true`. */
  setDefault?: boolean
  /** Mantém as legendas originais no MKV novo. Padrão `true`. */
  keepOriginalSubtitles?: boolean
}

/**
 * Saída do `pipeline`: `mux` (MKV novo, padrão), `subtitle` (só a legenda ao lado do vídeo, o MKV
 * não é tocado) ou `both`.
 */
export type OutputMode = 'mux' | 'subtitle' | 'both'

/**
 * Nome da legenda extraída: `player` = `<base>.<lang>.<ext>` (players carregam sozinhos; várias
 * faixas do mesmo idioma viram `<base>.<lang>.<n>.<ext>`), `track` = `<base>.<trackId>.<lang>.<ext>`.
 */
export type ExtractNaming = 'player' | 'track'

/**
 * Job Memory num job de tradução: `use` (padrão) consulta e grava o cache; `skip` ("ignorar
 * traduções salvas") trata todas as linhas como misses, mas continua gravando: as traduções novas
 * sobrescrevem as antigas, então o cache é corrigido, não só contornado.
 */
export type JobMemoryMode = 'use' | 'skip'

/**
 * Limpeza opcional da legenda antes da tradução (SRT e WebVTT; ASS/SSA ficam intactos). Congelada
 * no spec; o retry reusa. Ausente = sem limpeza. Espelho de `CleanupOptions` do parser.
 */
export interface SubtitleCleanupOptions {
  /** Trechos para surdos. */
  hearingImpaired: boolean
  /** Só tem efeito junto de `hearingImpaired`. */
  keepLyrics: boolean
  removeTags: boolean
  removeEmoji: boolean
}

/** O que a limpeza fez no arquivo: falas que saíram e falas que ficaram com o texto alterado. */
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

/** Pedido do renderer. Caminhos vêm do diálogo/drag & drop e são revalidados no Main. */
export type JobCreateRequest =
  | {
      kind: 'extract'
      source: string
      trackIds: number[]
      options?: {
        /** Padrão: `player` com uma só faixa, `track` com várias. */
        naming?: ExtractNaming
      }
    }
  | {
      kind: 'translate'
      source: string
      /** Padrão: `translation.defaultPresetId`. */
      presetId?: string
      /** Id OpenRouter. Padrão: `translation.defaultModel`. */
      model?: string
      /** Notas/contexto do usuário (sinopse, personagens…), até 4000 caracteres; vai no `<media>`. */
      notes?: string
      /**
       * Contexto do TMDB escolhido na UI (só quando "Include" está marcado). O Main busca os
       * detalhes e os congela no job.
       */
      media?: JobMediaRequest
      /** Padrão: `translation.defaultTargetLang`. */
      targetLang?: string
      sourceLang?: string
      /** Para em `awaiting-confirmation` com a estimativa de custo. Padrão `true`. */
      confirmBeforeTranslate?: boolean
      /** Só o Main (lotes) usa: a decisão do custo fica com o total do lote. */
      deferConfirmToBatch?: boolean
      /** Padrão `use`. Congelado no spec; o retry herda (ou troca, ver `jobs:retry`). */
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
      /** Padrão: `translation.defaultPresetId`. */
      presetId?: string
      /** Id OpenRouter. Padrão: `translation.defaultModel`. */
      model?: string
      /** Notas/contexto do usuário (sinopse, personagens…), até 4000 caracteres; vai no `<media>`. */
      notes?: string
      /**
       * Contexto do TMDB escolhido na UI (só quando "Include" está marcado). O Main busca os
       * detalhes e os congela no job.
       */
      media?: JobMediaRequest
      /** Padrão: `translation.defaultTargetLang`. */
      targetLang?: string
      sourceLang?: string
      options?: MuxOptions & {
        /** Padrão `mux`. */
        outputMode?: OutputMode
        /** @deprecated Use `outputMode`: `true` = `both`. Ignorado se `outputMode` vier. */
        alsoWriteSubtitle?: boolean
        includeSourceSubtitle?: boolean
      }
      /** Para em `awaiting-confirmation` com a estimativa de custo. Padrão `true`. */
      confirmBeforeTranslate?: boolean
      /** Só o Main (lotes) usa: a decisão do custo fica com o total do lote. */
      deferConfirmToBatch?: boolean
      /** Padrão `use`. Congelado no spec; o retry herda (ou troca, ver `jobs:retry`). */
      memory?: JobMemoryMode
      cleanup?: SubtitleCleanupOptions
    }

/** `[from, to)` em posições da linha do tempo dos traduzíveis (`timeIndex`). */
export type TimelineRange = readonly [from: number, to: number]

/**
 * Onde do episódio a tradução está. Faixas compactadas; posições vão de 0 a `total`.
 * `active` = chunks em voo; `lanes` = segmento de cada lane (cortes = fronteiras de paralelismo).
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
  /** 0..1 dentro da etapa, quando conhecido. */
  stepFraction?: number
  /** Etapa de tradução. */
  translation?: {
    done: number
    total: number
    cached: number
    /** Chunks concluídos, total e em voo (as lanes rodam em paralelo). */
    chunk?: { completed: number; count: number; inFlight: number }
    /** Mapa da linha do tempo para a barra de progresso. */
    timeline?: TranslationTimeline
  }
  cost?: number
  /**
   * Parado esperando o OpenRouter: `rate-limit` (teto por minuto), `cooldown` (429 recente na
   * faixa; vale para todos os jobs), `backoff` (retry após erro). Ausente = trabalhando.
   */
  waiting?: { reason: 'rate-limit' | 'cooldown' | 'backoff'; untilMs: number }
}

/**
 * Fala que ficou no idioma original. `excerpt`/`location` vêm do documento de origem (mesmo
 * formato de `CoverageEntry`); ausentes em jobs gravados antes de existirem.
 */
export interface FailedLine {
  cueId: number
  reason: 'UNTRANSLATED_VALIDATION_FAILED' | 'UNTRANSLATED_CONTENT_FILTERED'
  /** ≤ 120 caracteres, controles visíveis. */
  excerpt?: string
  location?: { line: number; endLine: number; startMs?: number; endMs?: number }
}

/** Uma fala onde o termo aparece: origem e tradução em texto corrido (≤ 120 caracteres). */
export interface TermOccurrence {
  cueId: number
  line: number
  startMs: number
  source: string
  translation: string
}

/** Uma forma de traduzir o termo e quantas falas a usam. */
export interface TermVariant {
  /** Como aparece na tradução (a grafia mais frequente). */
  text: string
  cues: number
  /** O termo foi mantido como no original. */
  kept: boolean
  /** Até 3 falas de exemplo. */
  examples: TermOccurrence[]
}

/** Termo recorrente da origem traduzido de mais de uma forma no mesmo arquivo. */
export interface TermVariation {
  /** Grafia mais frequente na origem (ex.: "Bro"). */
  term: string
  /** Falas traduzidas em que o termo aparece. */
  cues: number
  /** Ordenadas pela mais usada. Sempre ≥ 2. */
  variants: TermVariant[]
  /** Falas com o termo em que nenhuma das variantes foi encontrada (reformulação, omissão). */
  unmatched: number
  /** O glossário do preset já fixava este termo (`target`) e mesmo assim houve variação. */
  glossaryTarget?: string
}

/**
 * Entrada do glossário (com `target`) cujo alvo não aparece em algumas falas onde o termo de
 * origem aparece. Só informativo: nunca falha nem bloqueia o job.
 */
export interface GlossaryDeviation {
  source: string
  target: string
  /** Falas traduzidas com o termo de origem. */
  cues: number
  /** Dessas, as que não trazem o alvo. */
  deviations: number
  /** Até 3 falas sem o alvo. */
  examples: TermOccurrence[]
}

/**
 * Passada local de consistência após a tradução (sem LLM): termos recorrentes da origem (nomes,
 * apelidos, termos capitalizados) e as formas diferentes como foram traduzidos.
 */
export interface TermConsistencyReport {
  /** Falas comparadas (traduzidas de fato; as que ficaram iguais à origem não contam). */
  analyzedCues: number
  /** Termos recorrentes examinados. */
  candidates: number
  /** Só os termos com variação, do mais frequente ao menos. */
  terms: TermVariation[]
  /** Preset do job: onde fixar a variante escolhida. */
  preset: { id: string; name: string }
  /** Aderência ao glossário do preset (só entradas com desvio). Informativo. */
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
 * Últimas linhas `warn`/`error` do job, guardadas ao terminar (com teto de linhas e de bytes),
 * já redigidas. Cada linha é um `LogEntry` em JSON. Sobrevive à rotação de `main.log`.
 */
export interface JobLogExcerpt {
  lines: string[]
  /** Havia mais linhas do que o teto: as mais antigas ficaram de fora. */
  truncated: boolean
}

export interface JobResult {
  outputs: string[]
  /** Legenda gravada (`translate`/`pipeline` com saída `subtitle`/`both`); também está em `outputs`. */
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
   * `misses` inclui as `copies` (falas preenchidas com a tradução de outra; ausente em jobs
   * anteriores a este campo). `skipped`: o job ignorou as traduções salvas (`memory: 'skip'`);
   * `hits` é 0.
   */
  cache?: { hits: number; misses: number; copies?: number; skipped?: boolean }
  failedLines?: FailedLine[]
  /** Termos traduzidos de formas diferentes (ausente em jobs anteriores a esta passada). */
  consistency?: TermConsistencyReport
  /** O usuário dispensou as sugestões de `consistency` neste job (`jobs:dismiss-consistency`). */
  consistencyDismissed?: boolean
  /** O que a limpeza fez na legenda traduzida (só jobs com `cleanup`). */
  cleanup?: SubtitleCleanupReport
  /** Estimativa do preflight (a cobertura completa vem de `jobs:preflight`). */
  preflight?: PreflightEstimate
  /**
   * Novas tentativas das falas que ficaram no original (`jobs:retry-lines`). `usage`, `cache` e
   * `preflight` continuam sendo os da tradução do arquivo; aqui ficam a última tentativa (`lines`
   * enviadas, `translated` que entraram no arquivo) e o custo somado de todas.
   */
  lineRetry?: {
    lines: number
    translated: number
    usage?: NonNullable<JobResult['usage']>
  }
  /** Resumo de avisos e erros do job no log; gravado logo depois do estado terminal. */
  logExcerpt?: JobLogExcerpt
}

/** Mídia congelada no job, para a fila (título, arte, episódio). Sem sinopse. */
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
  /** Etapa atual (running) ou onde parou (failed/cancelled/interrupted). */
  step: JobStep | null
  /** Nome do arquivo de origem (para listar sem expor o caminho completo à toa). */
  source: string
  progress: JobProgress
  /** Só com contexto de mídia incluído. */
  media?: JobMediaSummary
  /** Só `translate`/`pipeline`: modelo, preset e idiomas congelados no spec. */
  translation?: JobTranslationSummary
  /** Só `translate`/`pipeline`: a escolha congelada no spec (jobs antigos = `use`). */
  memory?: JobMemoryMode
  result: JobResult | null
  error: { code: string; message: string } | null
  attempt: number
  createdAt: string
  updatedAt: string
  startedAt: string | null
  finishedAt: string | null
  /** Quando saiu da Fila (`jobs:remove`). Ausente = na Fila. Arquivado não retoma (`JOB_ARCHIVED`). */
  archivedAt?: string
}

/** Estados que o Histórico lista: tudo o que terminou, na Fila ou arquivado. */
export type JobHistoryStatus =
  'completed' | 'completed-with-warnings' | 'failed' | 'cancelled' | 'interrupted'

export interface JobHistoryRequest {
  limit: number
  offset: number
  /** Ausente = todos os terminais. */
  status?: JobHistoryStatus
  /** Período de criação do job (ISO 8601; `from` inclusivo, `to` exclusivo). */
  from?: string
  to?: string
  /** Nome do arquivo de origem ou da obra (sem acento nem caixa). Ver `JobRepository.historyPage`. */
  query?: string
}

/** Mesmo formato de `JobRepository.listPage`; `Job.archivedAt` presente = arquivado. */
export interface JobHistoryPage {
  total: number
  items: Job[]
  hasMore: boolean
}

/** Um job por id, ou os arquivados há mais de N dias. */
export type JobPurgeRequest = { id: string } | { olderThanDays: number }

export interface JobPurgeResult {
  deleted: number
}

export interface JobProgressEvent {
  id: string
  status: JobStatus
  progress: JobProgress
  /** Presente quando uma tentativa de falas foi cancelada e o resultado anterior foi restaurado sem reescrever saídas. */
  restored?: true
}

export interface SubtitleTrackInfo {
  id: number
  codecId: string
  /** `null` = não traduzível/extraível nesta versão (ver `unsupported`). */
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
  /** USD por token; `null` = preço dinâmico. */
  pricing: { prompt: number; completion: number } | null
  structuredOutputs: boolean
  responseFormat: boolean
  /** Família do tokenizer (GPT, Claude…): só GPT tem contagem local exata. */
  tokenizer?: string
  /**
   * Custo estimado em US$ de um episódio de referência (40 min, 800 falas), pelo estimador do
   * app com o preço do catálogo. `null` com preço dinâmico.
   */
  episodeCost: number | null
}

export interface ModelList {
  models: ModelSummary[]
  /** Ids recomendados para legendas presentes no catálogo, na ordem curada. */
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

/** Plano do batch `mux`: pasta ou arquivos soltos com MKVs e legendas misturados. */
export interface BatchMuxPlanRequest {
  kind: 'mux'
  source: BatchSource
}

export interface BatchPlanItem {
  path: string
  /** Relativo à pasta do batch (ou só o nome, para arquivos avulsos). */
  relPath: string
  /** Faixas do MKV (`extract`/`pipeline`). */
  tracks?: SubtitleTrackInfo[]
  /** Seleção automática: várias no `extract`, uma no `pipeline`, nenhuma no `translate`. */
  selected: number[]
  /**
   * `pipeline`: a legenda solta escolhida como fonte do item (vazio `selected`). Mesma forma do
   * `subtitle` de `batches:create`. Só existe quando ela venceu o ranqueamento.
   */
  subtitle?: { path: string; language?: string }
  /** `pipeline`: legendas soltas ao lado do vídeo, em ordem natural de nome (alternativas na UI). */
  looseSubtitles?: LooseSubtitleInfo[]
  /** Arquivo sem o que processar (o usuário pode removê-lo do plano ou escolher outra faixa). */
  skipped?: 'no-subtitle-track' | 'no-supported-track' | 'probe-failed'
  error?: string
}

export interface BatchPlan {
  kind: BatchKind
  /** Pasta de origem (espelhamento) ou `null`. */
  root: string | null
  items: BatchPlanItem[]
  /** Caminhos recusados pelo validador (arquivos avulsos). */
  rejected: { path: string; reason: string }[]
  /** Pasta com mais arquivos que o limite. */
  truncated: boolean
}

export interface BatchMuxPlanFile {
  path: string
  /** Relativo à pasta do batch (ou só o nome, para arquivos avulsos). */
  relPath: string
}

export interface BatchMuxPlanSubtitle extends BatchMuxPlanFile {
  /** Do sufixo do nome (`.pt-BR.srt`); `und` sem sufixo. Editável no `create`. */
  language: string
}

export interface BatchMuxPlanItem {
  video: BatchMuxPlanFile
  /** 1..32, em ordem natural. `matchedBy`: nome-base igual (certo) ou temporada/episódio. */
  subtitles: (BatchMuxPlanSubtitle & { matchedBy: 'name' | 'episode' })[]
}

/**
 * Plano de `kind: 'mux'`. Pareamento determinístico (docs/jobs.md): ambiguidade nunca é
 * resolvida sozinha, vai para `unmatched*` para o usuário decidir.
 */
export interface BatchMuxPlan {
  kind: 'mux'
  root: string | null
  /** Só vídeos com ao menos uma legenda. */
  items: BatchMuxPlanItem[]
  unmatchedVideos: BatchMuxPlanFile[]
  unmatchedSubtitles: BatchMuxPlanSubtitle[]
  rejected: { path: string; reason: string }[]
  truncated: boolean
}

/**
 * Obra de um batch (`translate`/`pipeline`): a unidade de contexto. Os arquivos da obra
 * compartilham a mídia do TMDB e, quando definidos, preset, modelo, idioma e notas, que
 * substituem os padrões do batch. Sem `media`, os jobs da obra não levam contexto de mídia.
 */
export interface BatchGroup {
  /** Rótulo da obra na UI. */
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
  /** Índice em `groups`. */
  group?: number
  /** Episódio da obra (série), quando a obra tem `media`. */
  season?: number
  episode?: number
}

/** Item de um batch `mux`: um MKV e 1..32 legendas externas (validadas e lidas no job). */
export interface BatchMuxCreateItem {
  video: string
  subtitles: { path: string; language: string; name?: string; default?: boolean }[]
}

export interface BatchCreateRequest {
  kind: BatchKind
  name?: string
  /** `plan.root`: revalidado. */
  root: string | null
  /** `BatchMuxCreateItem` se e somente se `kind: 'mux'`. */
  items: (BatchCreateItem | BatchMuxCreateItem)[]
  /** Só `translate`/`pipeline` (`mux` com `groups` é `INVALID_INPUT`). */
  groups?: BatchGroup[]
  /** Padrões do batch (cada um cai no padrão das configurações quando omitido). */
  presetId?: string
  model?: string
  notes?: string
  targetLang?: string
  sourceLang?: string
  /** A saída fica sempre ao lado de cada arquivo e substitui o que já existe. */
  options?: MuxOptions & {
    /** `pipeline`. Padrão `mux`. */
    outputMode?: OutputMode
    /** @deprecated Use `outputMode`. */
    alsoWriteSubtitle?: boolean
    /** `pipeline`: itens com `subtitle` levam a legenda original também no MKV. Padrão `false`. */
    includeSourceSubtitle?: boolean
    /** `extract`. Padrão: `player` com uma só faixa por item, `track` com várias. */
    extractNaming?: ExtractNaming
  }
  confirmBeforeTranslate?: boolean
  /** `translate`/`pipeline`: vale para todos os jobs do batch. Padrão `use`. */
  memory?: JobMemoryMode
  /** `translate`/`pipeline`: vale para todos os jobs do batch. */
  cleanup?: SubtitleCleanupOptions
}

export interface Batch {
  id: string
  /** `null`: arquivos avulsos sem nome dado; a UI monta o rótulo a partir de `total`. */
  name: string | null
  kind: BatchKind
  root: string | null
  createdAt: string
  total: number
  counts: Partial<Record<JobStatus, number>>
  /** `active` enquanto algum job não é terminal. */
  state: 'active' | 'finished'
  /** Obras identificadas no TMDB (rótulo de cada grupo com `media`), na ordem dos grupos. */
  works?: string[]
  /**
   * Total das estimativas dos jobs em `awaiting-confirmation` (`cost: null` se algum preço é
   * dinâmico). Cada fala que vai à IA em mais de um arquivo do mesmo grupo de cache conta uma vez:
   * `toTranslate` sem as repetidas, que ficam em `repeated` (a soma de `lines.toTranslate` dos
   * arquivos é `toTranslate + repeated`).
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

/** Por que um bloco não vai ao LLM (`skipped` benigno, `untranslated` fica no original). */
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

/** Espelho serializável do `CoverageReport` do parser (o Main checa a compatibilidade no tipo). */
export interface CoverageEntry {
  ref: { kind: 'cue'; cueId: number } | { kind: 'block'; blockIndex: number }
  status: 'skipped' | 'untranslated'
  severity: 'info' | 'warn'
  reason: CoverageReason
  /** Para a UI localizar a mensagem; o Main nunca manda texto. */
  params: Readonly<Record<string, string | number>>
  location: { line: number; endLine: number; startMs?: number; endMs?: number }
  /** ≤ 120 caracteres, controles visíveis. */
  excerpt: string
  outcome: 'kept-original' | 'omitted'
  /** Código do diagnóstico do parser que causou o bloco, quando houver. */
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
  /** `untranslated` primeiro, depois `skipped`; ordem do documento. */
  entries: readonly CoverageEntry[]
  /** `entries` cortado (totais completos). */
  truncated: boolean
}

/** Pedaço de uma fala da prévia: texto, tag de formatação (`{\an8}`, `<i>`) ou quebra de linha. */
export interface PreflightSamplePart {
  /** `tag` só em jobs antigos; hoje o Main grava só texto e quebras. */
  kind: 'text' | 'tag' | 'break'
  /** Controles visíveis; o conjunto de todos os pedaços tem no máximo 120 caracteres. */
  text: string
}

/** A fala real, entre as que vão à IA, desenhada como legenda na confirmação de custo. */
export interface PreflightSampleLine {
  cueId: number
  /** Linha (1-based) onde a fala começa no arquivo. */
  line: number
  startMs: number
  parts: readonly PreflightSamplePart[]
}

/** Severidade de um diagnóstico do parser. */

export type DiagnosticSeverity = 'info' | 'warn' | 'error'

/** Espelho serializável do `Diagnostic` do parser (o Main checa a compatibilidade no tipo). */
export interface ParserDiagnostic {
  /** Código estável (ex.: `SRT_OVERLAP`); a UI localiza a mensagem. */
  code: string
  severity: DiagnosticSeverity
  /** `auto`: a exportação reparada corrige sozinha; `report`: só informa. */
  fix: 'auto' | 'report'
  /** 1-based. */
  line: number
  /** 1-based. */
  column: number
  ref?: { kind: 'cue'; cueId: number } | { kind: 'block'; blockIndex: number }
  /** Para a UI localizar a mensagem; o Main nunca manda texto. */
  params?: Readonly<Record<string, string | number>>
}

/**
 * Confiança da detecção de encoding. `certain`: decisão determinística (BOM ou UTF-8 estrito);
 * os demais derivam da pontuação do detector (`score`): `high` ≥ 0.8, `medium` ≥ 0.5, senão `low`.
 */
export type EncodingConfidence = 'certain' | 'high' | 'medium' | 'low'

export interface DetectedEncoding {
  /** Ex.: `utf-8`, `utf-16le`, `windows-1252`. */
  name: string
  confidence: EncodingConfidence
  /** 0..1 do detector; `null` quando `confidence` é `certain`. */
  score: number | null
  /** O arquivo tinha BOM. */
  bom: boolean
  /** Estilo de quebra de linha do arquivo. */
  eol: 'lf' | 'crlf' | 'cr' | 'mixed'
}

export interface SubtitleInspection {
  file: { name: string; sizeBytes: number }
  format: SubtitleTextFormat
  encoding: DetectedEncoding
  diagnostics: {
    /** Ordem do arquivo. Cortado em `maxItems` (500); os totais seguem completos. */
    items: ParserDiagnostic[]
    totals: Record<DiagnosticSeverity, number>
    truncated: boolean
  }
  /** O que não seria traduzido (sem falhas do LLM: nada foi enviado). */
  coverage: CoverageReport
}

/** Estimativa do preflight (antes de qualquer chamada ao LLM). */
export interface PreflightEstimate {
  model: {
    id: string
    /** USD por token; `null` = preço dinâmico. */
    pricing: { prompt: number; completion: number } | null
    catalogFetchedAt: string | null
  }
  /** Tokenizer local (o200k) diferente do do modelo: faixa alargada em ±20%. */
  approximate: boolean
  /**
   * `total`: falas traduzíveis = `cached` + `toTranslate` + `copies`. `toTranslate`: falas
   * distintas enviadas ao LLM. `copies`: falas com o mesmo context hash de uma delas (letreiro
   * quadro a quadro), resolvidas sem requisição. `skipped` (nada a traduzir) e `untranslated`
   * (ficam como estão) completam as falas do arquivo (`CoverageReport.totals`); ausentes em jobs
   * anteriores a estes campos.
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
  /** O job ignora as traduções salvas: `cached` é 0 e o custo é cheio. Ausente em jobs antigos. */
  memory?: JobMemoryMode
  /**
   * Só jobs com `cleanup`. `lines` já conta a legenda limpa: as falas do arquivo são as de
   * `lines` mais `removedCues`.
   */
  cleanup?: SubtitleCleanupReport
  tokens: { input: Range; output: Range }
  /** USD; `null` quando o preço é dinâmico. */
  cost: Range | null
  /**
   * Só para modelos free: requisições previstas (chunks + margem de reparo) contra o que resta da
   * cota diária. `enough: null` = cota desconhecida. Não bloqueia; força a confirmação.
   */
  freeQuota?: FreeQuotaStatus & { requests: number; enough: boolean | null }
  /** Decisão tomada pelo job. */
  decision: 'auto-confirmed' | 'needs-confirmation' | 'confirmed'
  /**
   * Nova tentativa de algumas falas (`jobs:retry-lines`): `lines` conta só elas; o resto do
   * arquivo fica como está.
   */
  lineRetry?: true
}

/**
 * O que entrou no System Prompt de um job de tradução (idêntico em todos os chunks). Gravado
 * pelo preflight, antes de qualquer chamada ao LLM.
 */
export interface PromptSummary {
  /** Texto exato enviado como mensagem `system`. */
  system: string
  /** Tokens do System Prompt (o200k; aproximado para modelos de outra família). */
  systemTokens: number
  glossaryEntries: number
  /** O preset tem orientação de estilo (`<style>`). */
  style: boolean
  /** Bloco `<media>`: o que foi incluído. */
  media: {
    tmdb: boolean
    episode: boolean
    notes: boolean
    /**
     * O usuário pediu o contexto do TMDB, mas ele não pôde ser obtido: o `ErrorCode` do motivo
     * (jobs antigos guardam a frase pronta).
     */
    unavailable?: string
  }
}

export interface PresetImportResult {
  /** `null` se o diálogo foi cancelado. */
  path: string | null
  imported: Preset[]
  /** Entradas não importadas: inválidas (campo com problema) ou `name-taken` com `onConflict: 'skip'`. */
  skipped: { index: number; name?: string; reason: string }[]
}

/** `code` é um `ErrorCode` (ver `error-codes.ts`); tipado como string porque o Main é a fonte. */
export type IpcError = { code: string; message: string }
export type IpcResult<T> = { ok: true; data: T } | { ok: false; error: IpcError }

/** Canais request/response (ipcRenderer.invoke <-> ipcMain.handle). */
/** O que um pedido faria se criado agora (`jobs:start-preview`). */
export interface StartPreview {
  /** Pararia na revisão de custo; `null` = só dá para saber depois. */
  readonly needsReview: boolean | null
  /** Falas que iriam à IA (`0` = tudo em cache: a ação se chama "Gerar legenda", como na revisão). */
  readonly toTranslate?: number
}

export interface IpcInvokeContract {
  'app:get-info': { req: void; res: AppInfo }
  /** Nunca rejeita por falha de rede: devolve `offline: true`. Sem download nem instalação. */
  'app:check-update': { req: void; res: AppUpdateInfo }
  /** Snapshot atual do updater, sem rede (o renderer lê ao montar; depois segue `app:update-state`). */
  'app:get-update-state': { req: void; res: AppUpdateStatus }
  /**
   * Inicia o download (só em `available`, senão `UPDATE_NOT_READY`; `UPDATE_UNSUPPORTED` fora do
   * AppImage/instalador). Retorna na hora com `downloading`; progresso e fim vêm por `app:update-state`.
   */
  'app:download-update': { req: void; res: AppUpdateStatus }
  'app:cancel-update-download': { req: void; res: { cancelled: boolean } }
  /**
   * Só em `downloaded` (senão `UPDATE_NOT_READY`). Com job executando e sem `confirmJobs`,
   * `UPDATE_JOBS_ACTIVE`. Com confirmação: aborta jobs, encerra sidecars/DB e reinicia instalando.
   */
  'app:install-update': { req: { confirmJobs?: boolean }; res: { installing: true } }
  /** Só HTTPS para hosts da allowlist do Main (TMDB, OpenRouter, GitHub, Buy Me a Coffee); senão `URL_NOT_ALLOWED`. */
  'app:open-external': { req: { url: string }; res: { opened: true } }
  /**
   * O wizard de boas-vindas terminou ("Concluir"): libera a checagem automática de update da
   * sessão (se `updates.autoCheck` e a regra de onboarding valerem). Idempotente.
   */
  'app:onboarding-finished': { req: void; res: { acknowledged: true } }
  'sidecars:check': { req: void; res: SidecarReport }
  /** O que `sidecars:install` baixaria; a UI mostra antes de pedir o aceite. Vazio = nada a baixar. */
  'sidecars:plan': { req: { tools: string[] }; res: SidecarDownloadPlan }
  /** Chamado só depois do aceite na própria UI (`sidecars:plan`). */
  'sidecars:install': { req: { tools: string[] }; res: SidecarInstallResult }
  'sidecars:cancel': { req: void; res: { cancelled: boolean } }
  'memory:stats': { req: void; res: MemoryStats }
  /** Recusado com `MEMORY_BUSY` enquanto houver job ativo. */
  'memory:prune': { req: { olderThanDays: MemoryPruneScope }; res: MemoryPruneResult }
  /** Somente escrita: a chave nunca volta ao renderer. Conferida em `GET /key` antes (`LLM_AUTH`). */
  'settings:set-api-key': { req: { apiKey: string }; res: ApiKeyStatus }
  'settings:clear-api-key': { req: void; res: ApiKeyStatus }
  /** Validada no TMDB (`GET /configuration`) antes de ir para o vault: `TMDB_AUTH` se recusada. */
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
  /** Só o nome do arquivo é usado (nada é lido do disco). */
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
  /** Patch parcial, validado por chave; aplica as regras de favoritos/idiomas (`SETTINGS_CONFLICT`). */
  'settings:update': { req: Partial<PublicSettings>; res: PublicSettings }
  /** Volta as chaves ao padrão de fábrica ("Restore defaults"), com as mesmas regras do update. */
  'settings:reset': { req: { keys: (keyof PublicSettings)[] }; res: PublicSettings }
  /** Últimas entradas (mais antigas primeiro), de todos os arquivos rotacionados. */
  'logs:tail': { req: LogTailQuery; res: LogTailResult }
  /** Liga/desliga o envio de `logs:entry` (só enquanto a tela de logs está aberta). */
  'logs:watch': { req: { on: boolean }; res: { watching: boolean } }
  'logs:open-folder': { req: void; res: { opened: boolean } }
  /**
   * Diálogo nativo para salvar; home vira `~` e segredos são removidos. `null` = cancelado.
   * Com `jobId`, só as linhas dessa tarefa.
   */
  'logs:export': { req: LogExportQuery | void; res: { path: string | null } }
  /** Erro do renderer gravado no log (escopo `renderer`), com limite de taxa. */
  'logs:report': { req: RendererErrorReport; res: { accepted: boolean } }
  /** Embutidos primeiro, depois os personalizados. */
  'presets:list': { req: void; res: Preset[] }
  'presets:create': { req: PresetInput; res: Preset }
  /** `PRESET_READ_ONLY` nos embutidos. */
  'presets:update': { req: { id: string; preset: PresetInput }; res: Preset }
  /** Cópia editável (de embutido ou personalizado); nome padrão "<nome> (copy)". */
  'presets:duplicate': { req: { id: string; name?: string }; res: Preset }
  /** `PRESET_READ_ONLY` nos embutidos; `PRESET_IN_USE` enquanto um job não terminal o usa. */
  'presets:delete': { req: { id: string }; res: { deleted: true } }
  /** Diálogo nativo de salvar; `path: null` se cancelado. Embutidos também podem ser exportados. */
  'presets:export': { req: { ids: string[] }; res: { path: string | null; count: number } }
  /** Diálogo nativo de abrir (.json); sempre cria presets personalizados novos. */
  'presets:import': {
    req: { onConflict?: 'rename' | 'skip' }
    res: PresetImportResult
  }
  'models:list': { req: { force?: boolean }; res: ModelList }
  /** Cota diária de modelos `:free` (`GET /key`, cache de 30 s; override em Settings). */
  'models:free-quota': { req: void; res: FreeQuotaStatus }
  /** Faixas de legenda de um MKV (caminho revalidado no Main). */
  'media:probe': {
    /** `targetLang` marks `<base>.<targetLang>.<ext>` (the name the app writes) as `bakasubOutput`. */
    req: { path: string; targetLang?: string }
    res: MediaProbe
  }
  /** Diálogo nativo; caminhos já validados. `[]` se cancelado. */
  'dialog:open-files': {
    req: { kind: OpenDialogKind; multiple?: boolean }
    res: { paths: string[] }
  }
  /** Responde já com o job enfileirado; a execução é assíncrona (`jobs:progress`). */
  'jobs:create': { req: JobCreateRequest; res: Job }
  /**
   * Se o pedido, criado agora, pararia na revisão de custo. Sem criar job nem chamar o LLM: lê a
   * origem e a Job Memory. `null` quando só dá para saber depois (faixa embutida de vídeo) ou falhou.
   */
  'jobs:start-preview': { req: JobCreateRequest; res: StartPreview }
  'jobs:list': { req: void; res: Job[] }
  'jobs:get': { req: { id: string }; res: Job }
  'jobs:cancel': { req: { id: string }; res: Job }
  /**
   * `memory` ausente = a escolha original do job. Trocar refaz o preflight e a tradução (os
   * artefatos dessas etapas são descartados); só `translate`/`pipeline`.
   */
  'jobs:retry': { req: { id: string; memory?: JobMemoryMode }; res: Job }
  /**
   * Nova tentativa só das falas que ficaram no original de um job `completed-with-warnings`
   * (`translate`/`pipeline`). Volta à fila, estima só essas falas e para para confirmação (onde o
   * modelo pode ser trocado); depois substitui as saídas no lugar. `model` ausente = o do job.
   * Sem a tradução guardada (mais de 7 dias) → `JOB_INVALID_STATE`; job arquivado → `JOB_ARCHIVED`.
   */
  'jobs:retry-lines': { req: { id: string; model?: string }; res: Job }
  /**
   * Job concluído: um job novo com as mesmas escolhas que ignora o cache e substitui no lugar as
   * saídas do anterior. Passa pela revisão de custo como qualquer job.
   */
  'jobs:retranslate': { req: { id: string }; res: Job }
  /**
   * Tira da Fila um job terminal (`JOB_INVALID_STATE` nos demais): apaga o workdir e arquiva a linha
   * (custo, modelo, avisos e cobertura ficam; o job some de `jobs:list`). Repetir não faz nada.
   */
  'jobs:remove': { req: { id: string }; res: { removed: true } }
  /** Arquiva todos os concluídos/cancelados (falhas e interrompidos ficam). */
  'jobs:clear-completed': { req: void; res: { removed: string[] } }
  /**
   * Histórico paginado: jobs terminais, arquivados ou ainda na Fila, do mais recente ao mais antigo.
   * `query` olha só os 2.000 mais recentes que passam nos outros filtros (sem varrer a tabela).
   */
  'jobs:history': { req: JobHistoryRequest; res: JobHistoryPage }
  /**
   * Apaga de vez: um job terminal por id, ou os arquivados há mais de `olderThanDays` dias. Apaga
   * também o que sobrou do workdir. Job ativo → `JOB_INVALID_STATE`; id desconhecido → `JOB_NOT_FOUND`.
   * Sai de `/api/v1/stats`.
   */
  'jobs:purge': { req: JobPurgeRequest; res: JobPurgeResult }
  /** `awaiting-confirmation` -> fila; retoma na tradução, sem reextrair nem reestimar. */
  'jobs:confirm': { req: { id: string }; res: Job }
  /**
   * Troca o `memory` de um job em `awaiting-confirmation`: refaz só o preflight (volta à fila e
   * para de novo para confirmação, mesmo abaixo do limite de confirmação automática).
   */
  'jobs:set-memory': { req: { id: string; memory: JobMemoryMode }; res: Job }
  /**
   * Troca o modelo de um job em `awaiting-confirmation` (o preset congelado não muda no resto):
   * refaz só o preflight, como `jobs:set-memory`.
   */
  'jobs:set-model': { req: { id: string; model: string }; res: Job }
  /** Esconde as sugestões de consistência de termos deste job (job terminal; não toca no preset). */
  'jobs:dismiss-consistency': { req: { id: string }; res: Job }
  /**
   * Mostra no gerenciador de arquivos as saídas que o job registrou (um arquivo por pasta). O
   * caminho nunca vem do renderer. `missing`: saídas que não existem mais (apagadas ou movidas).
   */
  'jobs:reveal': { req: { id: string }; res: { revealed: string[]; missing: string[] } }
  /**
   * Inspeciona uma legenda (.srt/.ass/.ssa/.vtt) sem custo de LLM e sem criar job: diagnósticos
   * do parser, cobertura e encoding detectado. Caminho revalidado no Main.
   */
  'files:inspect': { req: { path: string }; res: SubtitleInspection }
  /** Estimativa + cobertura completa (o que não será traduzido, onde e por quê). */
  'jobs:preflight': {
    req: { id: string }
    res: {
      estimate: PreflightEstimate
      coverage: CoverageReport
      prompt?: PromptSummary
      /** Ausente em jobs anteriores a este campo e quando nada vai à IA. */
      sample?: PreflightSampleLine[]
    } | null
  }
  /** Pasta de entrada de um batch (legível). `null` se cancelado. */
  'dialog:open-folder': { req: void; res: { path: string | null } }
  /** Varre, faz o probe e pré-seleciona faixas; não cria nada. */
  'batches:plan': { req: BatchPlanRequest | BatchMuxPlanRequest; res: BatchPlan | BatchMuxPlan }
  /** Cria o batch e todos os jobs numa transação (um item inválido recusa tudo). */
  'batches:create': { req: BatchCreateRequest; res: Batch }
  'batches:list': { req: void; res: Batch[] }
  'batches:get': { req: { id: string }; res: Batch }
  'batches:jobs': { req: { id: string }; res: Job[] }
  'batches:cancel': { req: { id: string }; res: Batch }
  /** Só batches sem jobs ativos; remove também os jobs. */
  'batches:remove': { req: { id: string }; res: { removed: true } }
  /** Confirma todos os jobs do batch em `awaiting-confirmation`. */
  'batches:confirm': { req: { id: string }; res: Batch }
  /**
   * Volta à fila só os jobs do batch que falharam ou foram interrompidos (mesmo batch, mesmo spec,
   * retomando da etapa que parou). Concluídos e cancelados não mudam.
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

/** Para onde o clique numa notificação nativa leva a janela (evento `app:navigate`). */
export type NavigationTarget =
  { kind: 'job'; id: string } | { kind: 'batch'; id: string } | { kind: 'settings'; tab: 'about' }

/** Canais push (main -> renderer). Payload tipado por canal. */
export interface IpcEventContract {
  'sidecars:progress': SidecarProgress
  /** Uma ferramenta deixou de estar disponível: o relatório em cache está velho. */
  'sidecars:changed': null
  /** Cada transição do updater; `downloading` com throttle de 250 ms. */
  'app:update-state': AppUpdateStatus
  /** Throttle de 250 ms por job; transições de estado saem na hora. */
  'jobs:progress': JobProgressEvent
  /** Lotes a cada 250 ms, só enquanto `logs:watch` estiver ligado. */
  'logs:entry': LogEntry[]
  /** Clique numa notificação nativa: a janela já foi mostrada/focada; o renderer navega. */
  'app:navigate': NavigationTarget
  /** Resultado da última tentativa pós-tarefa enviada a uma integração. */
  'integrations:attempt': { id: IntegrationId; attempt: IntegrationNotifyAttempt }
  /** Notifies the UI when Sonarr/Radarr coverage or subtitle discovery updates/invalidates. */
  'library:coverage-updated': LibraryCoverageUpdatedEvent
}

export type InvokeChannel = keyof IpcInvokeContract
export type EventChannel = keyof IpcEventContract

/** Allowlists em runtime — o preload só expõe o que está listado aqui. */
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

/** Superfície tipada de `window.api`. */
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
    /** Drag & drop: caminho real de um `File` (`webUtils.getPathForFile`). Revalidado no Main. */
    pathFor(file: File): string
  }
  events: {
    on<C extends EventChannel>(
      channel: C,
      listener: (payload: IpcEventContract[C]) => void
    ): () => void
  }
}
