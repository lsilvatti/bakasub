import { join } from 'node:path'
import type { JobProgressEvent } from '../../shared/ipc-contract'
import { openDatabase, type DatabaseHandle } from '../database/client'
import { JobMemoryRepository } from '../database/repositories/job-memory.repository'
import { SecretsRepository } from '../database/repositories/secrets.repository'
import type { EventBus } from '../events/event-bus'
import { IntegrationsService } from '../integrations/integrations.service'
import { ArrArtworkService } from '../integrations/arr-artwork'
import {
  RadarrLibraryService,
  SonarrLibraryService,
  subscribeLibraryJobInvalidation
} from '../integrations/arr-library'
import { BazarrClient } from '../integrations/bazarr-client'
import { BazarrLibraryIndex, type BazarrRules } from '../integrations/bazarr-library'
import { JellyfinClient } from '../integrations/jellyfin-client'
import { RadarrClient } from '../integrations/radarr-client'
import { SonarrClient } from '../integrations/sonarr-client'
import {
  createBazarrPostJobNotifier,
  createJellyfinPostJobNotifier,
  createRadarrPostJobNotifier,
  createSonarrPostJobNotifier,
  subscribePostJobNotifiers,
  type PostJobSubscription
} from '../integrations/post-job-notifier'
import { createJobModule } from '../jobs/create-job-module'
import { logger, redactor } from '../logging/logger'
import { createMediaContextModule } from '../media-context/create-media-context-module'
import { JobMemoryService } from '../memory/job-memory.service'
import { jobLogExcerpt, type LogAccess } from '../operations/logs.operations'
import { createOperations, type OperationDependencies, type OperationRegistry } from '../operations'
import { PeriodicMaintenance } from '../services/periodic-maintenance'
import type { ShutdownCoordinator } from '../services/shutdown-coordinator'
import { uiLanguage, type UiLanguage } from '../services/ui-language'
import { SecretVault, type SafeStorageLike } from '../settings/secret-vault'
import { createSidecarModule } from '../sidecars/create-sidecar-manager'
import type { ConsentGate, SidecarMode } from '../sidecars/types'
import { createSubtitleSourceModule } from '../subtitle-sources/create-subtitle-source-module'

export interface AppCorePaths {
  database: string
  migrations: string
  cache: string
  bin: string
}

export interface AppCoreOptions {
  paths: AppCorePaths
  events: EventBus
  shutdown: ShutdownCoordinator
  /** Wraps the vault's master key: the OS keyring (desktop) or `/config/master_key` (server). */
  safeStorage: SafeStorageLike | null
  appVersion: string
  /** Fallback language of the text the host shows itself, before the setting is read. */
  systemLocale: () => string
  /** Bundled 7za, used to unpack the sidecar archives. */
  sevenZipPath: string
  /** Last check before a sidecar download: the desktop asked in the app; the server refuses. */
  consent: ConsentGate
  /** Every job event, besides the bus (e.g. native notifications). */
  onJobEvent?: (event: JobProgressEvent) => void
  setLogLevel: (level: 'info' | 'debug') => void
  /** Log files the jobs' warning summary is read from. Without it no summary is stored. */
  logs?: Pick<LogAccess, 'file' | 'keep'>
  /** `system` = only the installed video tools, never a download (server). Default `managed`. */
  sidecarMode?: SidecarMode
  /** Dev `--no-sidecar`: the system tools are ignored, so the download can be tested. */
  ignoreSystemTools?: boolean
  /** Gates media-server integrations and Library endpoints/warmups. Defaults to `true`. */
  integrationsEnabled?: boolean
  env?: NodeJS.ProcessEnv
}

/** What only the host provides to build the operations registry. */
export type HostOperationDependencies = Pick<
  OperationDependencies,
  'appInfo' | 'appUpdate' | 'autoCheck' | 'logs' | 'opener'
>

export interface AppCore {
  integrationsEnabled: boolean
  database: DatabaseHandle
  memory: JobMemoryService
  vault: SecretVault
  integrations: IntegrationsService
  jellyfin: JellyfinClient
  bazarr: BazarrClient
  sonarr: SonarrClient
  radarr: RadarrClient
  arrArtwork: ArrArtworkService
  sonarrLibrary: SonarrLibraryService
  radarrLibrary: RadarrLibraryService
  postJob: PostJobSubscription
  subtitleSources: ReturnType<typeof createSubtitleSourceModule>
  mediaContext: ReturnType<typeof createMediaContextModule>
  sidecars: ReturnType<typeof createSidecarModule>
  jobs: ReturnType<typeof createJobModule>
  /** App language for the text the host shows itself (setting, else the system locale). */
  language: () => Promise<UiLanguage>
  /** Registers the job disposer last and starts the queue (resumes or fails stale jobs). */
  start(): Promise<void>
  operations(host: HostOperationDependencies): OperationRegistry
  /** Logs where each tool comes from, its path and version (never blocks the boot). */
  checkTools(): void
}

/** Limpeza periódica (servidor headless de vida longa): diária, adiada de hora em hora se ocupada. */
const MAINTENANCE_FIRST_DELAY_MS = 10 * 60_000
const MAINTENANCE_INTERVAL_MS = 24 * 60 * 60_000
const MAINTENANCE_RETRY_MS = 60 * 60_000

/**
 * Composition root shared by the desktop Main and the headless server: database, Job Memory,
 * vault, TMDB, subtitle sources, sidecars and the job layer, with their disposers registered
 * on the coordinator. Nothing here imports `electron`.
 *
 * Call `start()` once the host has wired its own listeners: it registers the job disposer
 * last (LIFO: jobs abort before sidecars, Job Memory and the database) and starts the queue.
 */
export async function createAppCore(o: AppCoreOptions): Promise<AppCore> {
  const { events, shutdown } = o
  const integrationsEnabled = o.integrationsEnabled ?? true

  const database = await openDatabase({ file: o.paths.database, migrations: o.paths.migrations })
  shutdown.register('database', () => database.close())
  // LIFO: registrado depois do banco => termina as escritas em andamento antes do close.
  let isBusy = (): boolean => false
  const memory = new JobMemoryService(new JobMemoryRepository(database.db), {
    isBusy: () => isBusy()
  })
  shutdown.register('job-memory', () => memory.dispose())

  const vault = await SecretVault.open(new SecretsRepository(database.db), o.safeStorage)
  logger.app.info(`secret vault ready (protection: ${vault.protection})`)
  if (vault.recovered) logger.app.warn('secret vault master key was unrecoverable; secrets reset')
  redactor.add(await vault.get('openrouter.apiKey'))
  redactor.add(await vault.get('tmdb.credential'))
  redactor.add(await vault.get('opensubtitles.apiKey'))
  redactor.add(await vault.get('server.apiKey'))
  redactor.add(await vault.get('integrations.jellyfin.apiKey'))
  redactor.add(await vault.get('integrations.bazarr.apiKey'))
  redactor.add(await vault.get('integrations.sonarr.apiKey'))
  redactor.add(await vault.get('integrations.radarr.apiKey'))

  const subtitleSources = createSubtitleSourceModule({
    vault,
    cacheDir: o.paths.cache,
    appVersion: o.appVersion,
    onSecret: (secret) => redactor.add(secret)
  })

  const mediaContext = createMediaContextModule({
    db: database.db,
    vault,
    cacheDir: o.paths.cache
  })

  // Language of the text the host shows itself. `jobModule` is created below; every caller
  // only runs later (a user action or a job event).
  const language = async (): Promise<UiLanguage> =>
    uiLanguage(await jobModule.settings.get('ui.language'), o.systemLocale())

  const sidecarModule = createSidecarModule({
    binDir: o.paths.bin,
    cacheDir: o.paths.cache,
    sevenZipPath: o.sevenZipPath,
    consent: o.consent,
    emitProgress: (p) => events.emit('sidecars:progress', p),
    emitChanged: () => events.emit('sidecars:changed', null),
    log: logger.sidecar,
    mode: o.sidecarMode,
    ignoreSystemTools: o.ignoreSystemTools,
    env: o.env
  })
  // Remove `.partial-*` e artefatos órfãos de instalações anteriores (best-effort, não bloqueia o boot).
  void sidecarModule.manager.collectGarbage()
  shutdown.register('sidecars', async () => {
    sidecarModule.manager.dispose()
    await sidecarModule.runner.disposeAll()
  })

  const jobModule = createJobModule({
    db: database.db,
    memory,
    vault,
    runner: sidecarModule.runner,
    tools: sidecarModule.manager,
    workRoot: join(o.paths.cache, 'jobs'),
    emit: (e) => {
      events.emit('jobs:progress', e)
      o.onJobEvent?.(e)
    },
    mediaContext: mediaContext.service,
    ...(o.logs ? { logExcerpt: (id: string) => jobLogExcerpt(o.logs!, id) } : {}),
    onSettingsChanged: (keys) => {
      if (keys.includes('logs.level')) void jobModule.settings.get('logs.level').then(o.setLogLevel)
    },
    log: { jobs: logger.jobs, llm: logger.llm }
  })
  isBusy = () => jobModule.jobs.isBusy()
  o.setLogLevel(await jobModule.settings.get('logs.level'))

  const integrations = new IntegrationsService(jobModule.settings, vault)
  const jellyfin = new JellyfinClient({
    getConfig: () => integrations.getConfig('jellyfin'),
    getApiKey: () => integrations.getApiKey('jellyfin'),
    log: logger.http
  })
  const jellyfinNotifier = createJellyfinPostJobNotifier({
    integrations,
    jellyfin,
    log: logger.http
  })
  const bazarr = new BazarrClient({
    getConfig: () => integrations.getConfig('bazarr'),
    getApiKey: () => integrations.getApiKey('bazarr'),
    log: logger.http
  })
  const sonarr = new SonarrClient({
    getConfig: () => integrations.getConfig('sonarr'),
    getApiKey: () => integrations.getApiKey('sonarr'),
    log: logger.http
  })
  const radarr = new RadarrClient({
    getConfig: () => integrations.getConfig('radarr'),
    getApiKey: () => integrations.getApiKey('radarr'),
    log: logger.http
  })
  const arrArtwork = new ArrArtworkService({
    cache: mediaContext.artwork,
    sonarr,
    radarr
  })
  const getDefaultTargetLang = (): Promise<string | null> =>
    jobModule.settings.get('translation.defaultTargetLang')
  const bazarrLibrary = new BazarrLibraryIndex(bazarr)
  // Library coverage follows Bazarr (equivalences, "not wanted"): read on list load / Refresh only.
  const getBazarrRules = async (opts?: { refresh?: boolean }): Promise<BazarrRules> =>
    bazarrLibrary.rules(await integrations.getConfig('bazarr'), opts)
  const sonarrLibrary = new SonarrLibraryService({
    sonarr,
    getConfig: () => integrations.getConfig('sonarr'),
    hasApiKey: () => vault.has('integrations.sonarr.apiKey'),
    getDefaultTargetLang,
    getBazarrRules,
    events,
    log: logger.http
  })
  const radarrLibrary = new RadarrLibraryService({
    radarr,
    getConfig: () => integrations.getConfig('radarr'),
    hasApiKey: () => vault.has('integrations.radarr.apiKey'),
    getDefaultTargetLang,
    getBazarrRules,
    events,
    log: logger.http
  })
  const unsubSonarrInvalidate = sonarr.onInvalidate((seriesId) => {
    if (seriesId === undefined) sonarrLibrary.invalidateAll()
    else sonarrLibrary.invalidateSeries(seriesId)
  })
  const unsubRadarrInvalidate = radarr.onInvalidate((movieId) => {
    if (movieId === undefined) radarrLibrary.invalidateAll()
    else radarrLibrary.invalidateMovie(movieId)
  })
  const unsubLibraryJobs = integrationsEnabled
    ? subscribeLibraryJobInvalidation({
        events,
        getJob: (id) => jobModule.jobs.get(id),
        sonarrLibrary,
        radarrLibrary,
        log: logger.jobs
      })
    : () => undefined
  shutdown.register('arr-library', () => {
    unsubSonarrInvalidate()
    unsubRadarrInvalidate()
    unsubLibraryJobs()
    sonarrLibrary.dispose()
    radarrLibrary.dispose()
  })
  const bazarrNotifier = createBazarrPostJobNotifier({
    integrations,
    bazarr,
    library: bazarrLibrary,
    log: logger.http
  })
  const sonarrNotifier = createSonarrPostJobNotifier({
    integrations,
    sonarr,
    onRescanned: (seriesId) => sonarrLibrary.invalidateSeries(seriesId),
    log: logger.http
  })
  const radarrNotifier = createRadarrPostJobNotifier({
    integrations,
    radarr,
    onRescanned: (movieId) => radarrLibrary.invalidateMovie(movieId),
    log: logger.http
  })
  const postJob: PostJobSubscription = integrationsEnabled
    ? subscribePostJobNotifiers({
        events,
        getJob: (id) => jobModule.jobs.get(id),
        notifiers: [jellyfinNotifier, bazarrNotifier, sonarrNotifier, radarrNotifier],
        log: logger.jobs
      })
    : {
        dispose: () => undefined,
        flushAndDispose: () => Promise.resolve(),
        getLastAttempt: () => null,
        idle: () => Promise.resolve()
      }
  // Registered before `jobs` (LIFO): jobs settle first, then pending notifications get a bounded flush.
  shutdown.register('post-job-notifiers', () => postJob.flushAndDispose())

  return {
    integrationsEnabled,
    database,
    memory,
    vault,
    integrations,
    jellyfin,
    bazarr,
    sonarr,
    radarr,
    arrArtwork,
    sonarrLibrary,
    radarrLibrary,
    postJob,
    subtitleSources,
    mediaContext,
    sidecars: sidecarModule,
    jobs: jobModule,
    language,

    async start(): Promise<void> {
      shutdown.register('jobs', () => jobModule.jobs.dispose(5000))
      await jobModule.jobs.init()
      // LIFO: registrado depois de `jobs`, para antes deles e bem antes do banco fechar.
      const maintenance = new PeriodicMaintenance({
        tasks: [
          { name: 'job garbage collection', run: () => jobModule.jobs.collectGarbage() },
          { name: 'expired media cache', run: () => mediaContext.pruneCache() },
          {
            name: 'opensubtitles cache',
            run: async () => subtitleSources.service.pruneCache(await jobModule.jobs.inputsInUse())
          }
        ],
        isBusy: () => jobModule.jobs.isBusy(),
        firstDelayMs: MAINTENANCE_FIRST_DELAY_MS,
        intervalMs: MAINTENANCE_INTERVAL_MS,
        retryMs: MAINTENANCE_RETRY_MS,
        log: logger.app
      })
      shutdown.register('maintenance', () => maintenance.dispose())
      maintenance.start()
      if (integrationsEnabled) {
        void sonarrLibrary.warmup()
        void radarrLibrary.warmup()
      }
    },

    operations(host: HostOperationDependencies): OperationRegistry {
      return createOperations({
        ...host,
        integrationsEnabled,
        sidecars: sidecarModule.manager,
        memory,
        vault,
        preferences: jobModule.preferences,
        integrations,
        jellyfin,
        bazarr,
        sonarr,
        radarr,
        sonarrLibrary,
        radarrLibrary,
        postJobLastAttempt: (id) => postJob.getLastAttempt(id),
        onIntegrationChanged: (id) => {
          if (id === 'bazarr') {
            bazarrLibrary.invalidate()
            // Coverage depends on Bazarr's rules: open Library lists refetch with the new ones.
            sonarrLibrary.notifyRulesChanged()
            radarrLibrary.notifyRulesChanged()
          }
          if (id === 'sonarr') sonarr.invalidate()
          if (id === 'radarr') radarr.invalidate()
        },
        presets: jobModule.presets,
        jobs: jobModule.jobs,
        startPreview: jobModule.startPreview,
        mkv: jobModule.mkv,
        models: jobModule.models,
        batches: jobModule.batches,
        freeQuota: jobModule.freeQuota,
        validateApiKey: jobModule.validateApiKey,
        tmdb: mediaContext.tmdb,
        mediaContext: mediaContext.service,
        subtitleSources,
        language
      })
    },

    checkTools(): void {
      void sidecarModule.manager
        .check()
        .catch((err) => logger.sidecar.warn('checagem das ferramentas no boot falhou', err))
    }
  }
}
