/**
 * Every query key in one place, so invalidation and event patches can't drift from the queries.
 * Hierarchical: invalidating `qk.jobs.all` also covers the list and every detail.
 */
export const qk = {
  app: {
    info: () => ['app', 'info'] as const,
    update: () => ['app', 'update'] as const
  },
  sidecars: {
    all: ['sidecars'] as const,
    report: () => ['sidecars', 'report'] as const
  },
  settings: {
    all: () => ['settings', 'values'] as const,
    apiKey: () => ['settings', 'api-key'] as const,
    dashboardKey: () => ['settings', 'dashboard-key'] as const,
    /** Web UI only: how browsers sign in to the server. */
    accessConfig: () => ['settings', 'access-config'] as const,
    tmdbKey: () => ['settings', 'tmdb-key'] as const,
    openSubtitles: () => ['settings', 'opensubtitles'] as const
  },
  models: {
    all: ['models'] as const,
    list: () => ['models', 'list'] as const,
    freeQuota: () => ['models', 'free-quota'] as const
  },
  presets: {
    list: () => ['presets', 'list'] as const
  },
  media: {
    probe: (path: string) => ['media', 'probe', path] as const,
    identify: (name: string) => ['media', 'identify', name] as const,
    search: (q: string) => ['media', 'search', q.trim().toLowerCase()] as const,
    lookup: (kind: string, id: number, season: number, episode: number) =>
      ['media', 'lookup', kind, id, season, episode] as const,
    findByTvdb: (tvdbId: number) => ['media', 'find-by-tvdb', tvdbId] as const
  },
  subtitles: {
    search: (request: unknown) => ['subtitles', 'search', request] as const
  },
  memory: {
    stats: () => ['memory', 'stats'] as const
  },
  batches: {
    all: ['batches'] as const,
    plan: (kind: string, source: unknown) => ['batches', 'plan', kind, source] as const,
    /** One entry per batch: `useBatch` invalidates it when the statuses of its jobs change. */
    detail: (id: string) => ['batches', 'detail', id] as const,
    /** `ids`: the batches the jobs list points to, so a new batch is fetched when it appears. */
    list: (ids: string) => ['batches', 'list', ids] as const
  },
  files: {
    inspect: (path: string) => ['files', 'inspect', path] as const,
    /** Web UI only: one folder of the server's mounted roots. */
    volume: (show: string, path: string | null, query = '') =>
      ['files', 'volume', show, path ?? '', query] as const
  },
  integrations: {
    all: ['integrations'] as const,
    get: (id: string) => ['integrations', 'get', id] as const,
    jellyfinFolders: () => ['integrations', 'jellyfin', 'folders'] as const,
    bazarrStatus: () => ['integrations', 'bazarr', 'status'] as const,
    sonarrFolders: () => ['integrations', 'sonarr', 'folders'] as const,
    sonarrTags: () => ['integrations', 'sonarr', 'tags'] as const,
    radarrFolders: () => ['integrations', 'radarr', 'folders'] as const,
    radarrTags: () => ['integrations', 'radarr', 'tags'] as const,
    lastAttempt: (id: string) => ['integrations', 'last-attempt', id] as const
  },
  library: {
    all: ['library'] as const,
    sonarr: () => ['library', 'sonarr'] as const,
    sonarrSeries: (targetLang?: string) =>
      ['library', 'sonarr', 'series', targetLang ?? '__default__'] as const,
    sonarrSeriesDetail: (seriesId: number, targetLang?: string) =>
      ['library', 'sonarr', 'series-detail', seriesId, targetLang ?? '__default__'] as const,
    radarr: () => ['library', 'radarr'] as const,
    radarrMovies: (targetLang?: string) =>
      ['library', 'radarr', 'movies', targetLang ?? '__default__'] as const,
    radarrMovieDetail: (movieId: number, targetLang?: string) =>
      ['library', 'radarr', 'movie-detail', movieId, targetLang ?? '__default__'] as const
  },
  logs: {
    job: (id: string, minLevel: string) => ['logs', 'job', id, minLevel] as const
  },
  jobs: {
    all: ['jobs'] as const,
    list: () => ['jobs', 'list'] as const,
    detail: (id: string) => ['jobs', 'detail', id] as const,
    /** Every history query (any filter): invalidated when a job ends, is archived or deleted. */
    historyAll: ['jobs', 'history'] as const,
    history: (status: string, query: string) => ['jobs', 'history', status, query] as const,
    preflight: (id: string) => ['jobs', 'preflight', id] as const,
    startPreviewAll: ['jobs', 'start-preview'] as const,
    startPreview: (request: unknown) => ['jobs', 'start-preview', request] as const
  }
}
