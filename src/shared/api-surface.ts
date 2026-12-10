import type {
  BakaSubApi,
  BatchMuxPlanRequest,
  BatchPlanRequest,
  InvokeChannel,
  IpcInvokeContract,
  IpcResult
} from './ipc-contract'

/** One request/response call on a transport (IPC on the desktop, HTTP in the browser). */
export type Invoke = <C extends InvokeChannel>(
  channel: C,
  ...args: IpcInvokeContract[C]['req'] extends void ? [] : [IpcInvokeContract[C]['req']]
) => Promise<IpcResult<IpcInvokeContract[C]['res']>>

/** What only the host can provide: no channel behind it. */
export interface ApiHostParts {
  files: Pick<BakaSubApi['files'], 'pathFor'>
  events: BakaSubApi['events']
}

/**
 * `window.api` over any transport: the one mapping from methods to channels and payloads,
 * shared by the Electron preload and the web adapter, so both hosts expose the same contract.
 */
export function createApiSurface(invoke: Invoke, host: ApiHostParts): BakaSubApi {
  return {
    app: {
      getInfo: () => invoke('app:get-info'),
      checkUpdate: () => invoke('app:check-update'),
      getUpdateState: () => invoke('app:get-update-state'),
      downloadUpdate: () => invoke('app:download-update'),
      cancelUpdateDownload: () => invoke('app:cancel-update-download'),
      installUpdate: (opts) => invoke('app:install-update', opts ?? {}),
      openExternal: (url) => invoke('app:open-external', { url }),
      onboardingFinished: () => invoke('app:onboarding-finished')
    },
    sidecars: {
      check: () => invoke('sidecars:check'),
      plan: (tools) => invoke('sidecars:plan', { tools }),
      install: (tools) => invoke('sidecars:install', { tools }),
      cancel: () => invoke('sidecars:cancel')
    },
    memory: {
      stats: () => invoke('memory:stats'),
      prune: (olderThanDays) => invoke('memory:prune', { olderThanDays })
    },
    settings: {
      setApiKey: (apiKey) => invoke('settings:set-api-key', { apiKey }),
      clearApiKey: () => invoke('settings:clear-api-key'),
      apiKeyStatus: () => invoke('settings:api-key-status'),
      dashboardKeyStatus: () => invoke('settings:dashboard-key-status'),
      rotateDashboardKey: () => invoke('settings:rotate-dashboard-key'),
      clearDashboardKey: () => invoke('settings:clear-dashboard-key'),
      setTmdbKey: (key) => invoke('settings:set-tmdb-key', { key }),
      clearTmdbKey: () => invoke('settings:clear-tmdb-key'),
      tmdbKeyStatus: () => invoke('settings:tmdb-key-status'),
      setOpenSubtitlesKey: (key) => invoke('settings:set-opensubtitles-key', { key }),
      clearOpenSubtitlesKey: () => invoke('settings:clear-opensubtitles-key'),
      openSubtitlesStatus: () => invoke('settings:opensubtitles-status'),
      openSubtitlesLogin: (username, password) =>
        invoke('settings:opensubtitles-login', { username, password }),
      openSubtitlesLogout: () => invoke('settings:opensubtitles-logout'),
      get: () => invoke('settings:get'),
      update: (patch) => invoke('settings:update', patch),
      reset: (keys) => invoke('settings:reset', { keys })
    },
    logs: {
      tail: (query) => invoke('logs:tail', query ?? {}),
      watch: (on) => invoke('logs:watch', { on }),
      openFolder: () => invoke('logs:open-folder'),
      export: (query) => invoke('logs:export', query ?? {}),
      report: (report) => invoke('logs:report', report)
    },
    presets: {
      list: () => invoke('presets:list'),
      create: (preset) => invoke('presets:create', preset),
      update: (id, preset) => invoke('presets:update', { id, preset }),
      duplicate: (id, name) => invoke('presets:duplicate', { id, name }),
      delete: (id) => invoke('presets:delete', { id }),
      export: (ids) => invoke('presets:export', { ids }),
      import: (onConflict) => invoke('presets:import', { onConflict })
    },
    models: {
      list: (force) => invoke('models:list', { force }),
      freeQuota: () => invoke('models:free-quota')
    },
    media: {
      probe: (path, targetLang) => invoke('media:probe', { path, targetLang }),
      identify: (name) => invoke('media:identify', { name }),
      search: (query) => invoke('media:search', { query }),
      lookup: (ref, episode) => invoke('media:lookup', { ref, ...episode }),
      findByTvdb: (tvdbId) => invoke('media:find-by-tvdb', { tvdbId })
    },
    dialog: {
      openFiles: (kind, multiple) => invoke('dialog:open-files', { kind, multiple }),
      openFolder: () => invoke('dialog:open-folder')
    },
    batches: {
      plan: ((request: BatchPlanRequest | BatchMuxPlanRequest) =>
        invoke('batches:plan', request)) as BakaSubApi['batches']['plan'],
      create: (request) => invoke('batches:create', request),
      list: () => invoke('batches:list'),
      get: (id) => invoke('batches:get', { id }),
      jobs: (id) => invoke('batches:jobs', { id }),
      cancel: (id) => invoke('batches:cancel', { id }),
      remove: (id) => invoke('batches:remove', { id }),
      confirm: (id) => invoke('batches:confirm', { id }),
      retryFailed: (id) => invoke('batches:retry-failed', { id })
    },
    jobs: {
      create: (request) => invoke('jobs:create', request),
      startPreview: (request) => invoke('jobs:start-preview', request),
      list: () => invoke('jobs:list'),
      get: (id) => invoke('jobs:get', { id }),
      cancel: (id) => invoke('jobs:cancel', { id }),
      retry: (id, memory) => invoke('jobs:retry', memory ? { id, memory } : { id }),
      retryLines: (id, model) => invoke('jobs:retry-lines', model ? { id, model } : { id }),
      retranslate: (id) => invoke('jobs:retranslate', { id }),
      remove: (id) => invoke('jobs:remove', { id }),
      clearCompleted: () => invoke('jobs:clear-completed'),
      history: (request) => invoke('jobs:history', request),
      purge: (request) => invoke('jobs:purge', request),
      confirm: (id) => invoke('jobs:confirm', { id }),
      setMemory: (id, memory) => invoke('jobs:set-memory', { id, memory }),
      setModel: (id, model) => invoke('jobs:set-model', { id, model }),
      dismissConsistency: (id) => invoke('jobs:dismiss-consistency', { id }),
      reveal: (id) => invoke('jobs:reveal', { id }),
      preflight: (id) => invoke('jobs:preflight', { id })
    },
    subtitles: {
      search: (request) => invoke('subtitles:search', request),
      download: (fileId) => invoke('subtitles:download', { fileId })
    },
    integrations: {
      list: () => invoke('integrations:list'),
      get: (id) => invoke('integrations:get', { id }),
      set: (input) => invoke('integrations:set', input),
      clearKey: (id) => invoke('integrations:clear-key', { id }),
      jellyfinTest: (input) => invoke('integrations:jellyfin-test', input),
      jellyfinFolders: () => invoke('integrations:jellyfin-folders'),
      jellyfinRefresh: () => invoke('integrations:jellyfin-refresh'),
      bazarrTest: (input) => invoke('integrations:bazarr-test', input),
      sonarrTest: (input) => invoke('integrations:sonarr-test', input),
      sonarrFolders: (input) => invoke('integrations:sonarr-folders', input),
      sonarrTags: (input) => invoke('integrations:sonarr-tags', input),
      radarrTest: (input) => invoke('integrations:radarr-test', input),
      radarrFolders: (input) => invoke('integrations:radarr-folders', input),
      radarrTags: (input) => invoke('integrations:radarr-tags', input),
      lastAttempt: (id) => invoke('integrations:last-attempt', { id })
    },
    library: {
      sonarrSeries: (input) => invoke('library:sonarr-series', input),
      sonarrSeriesDetail: (input) => invoke('library:sonarr-series-detail', input),
      sonarrPrioritize: (seriesIds) => invoke('library:sonarr-prioritize', { seriesIds }),
      radarrMovies: (input) => invoke('library:radarr-movies', input),
      radarrMovieDetail: (input) => invoke('library:radarr-movie-detail', input),
      radarrPrioritize: (movieIds) => invoke('library:radarr-prioritize', { movieIds })
    },
    files: {
      inspect: (path) => invoke('files:inspect', { path }),
      pathFor: host.files.pathFor
    },
    events: host.events
  }
}
