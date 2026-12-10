import { sql } from 'drizzle-orm'
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { AddressInfo } from 'node:net'
import { path7za } from '7zip-bin'
import type { FastifyInstance } from 'fastify'
import { createAppCore } from '../main/bootstrap/create-app-core'
import { OPENSUBTITLES_CACHE_DIR } from '../main/subtitle-sources/create-subtitle-source-module'
import { createEventBus } from '../main/events/event-bus'
import { LOG_FILES_KEPT, MAX_LOG_BYTES, logger, redactor, setLogSink } from '../main/logging/logger'
import { AppUpdater, type UpdaterLike } from '../main/services/app-updater'
import { ShutdownCoordinator } from '../main/services/shutdown-coordinator'
import type { AppInfo } from '../shared/ipc-contract'
import type { ServerConfig } from './config'
import { createHttpServer } from './http/create-http-server'
import { createApiV1Routes } from './http/api-v1'
import { NodeLogSink } from './logging/node-log-sink'
import { assertAllowedPaths } from './files/path-policy'
import { selectionOf, selectionPicker } from './files/selection-picker'
import { SubtitleCacheRoot } from './files/subtitle-cache-root'
import { VolumeRoots } from './files/volume-roots'
import { registerWebRoutes } from './http/web-routes'
import { headlessOpener, refuseDownloads } from './platform/headless-ports'
import { AUTH_CONFIG_FILE, AuthConfigStore } from './http/auth-config'
import { REVOKED_SESSIONS_FILE, RevokedSessions } from './http/revoked-sessions'
import { generateSetupCode } from './http/setup-code'
import { ensureMasterKey, MasterKeyStorage } from './platform/master-key'
import { detectMountedVolumes } from './files/mounted-volumes'

export interface BootOptions {
  config: ServerConfig
  version: string
  env?: NodeJS.ProcessEnv
  /** Log lines; defaults to stdout. Tests capture them. */
  stdout?: (line: string) => void
  /** SSE heartbeat; tests shorten it. */
  heartbeatMs?: number
}

export interface RunningServer {
  http: FastifyInstance
  /** `http://host:port` actually bound (port `0` picks a free one). */
  url: string
  shutdown: ShutdownCoordinator
  /** Graceful stop: HTTP first, then jobs, sidecars, Job Memory and the database (WAL checkpoint). */
  close(): Promise<void>
}

/** Never consulted: the updater is built with `disabledReason`, so every call short-circuits. */
const inertUpdater: UpdaterLike = {
  autoDownload: false,
  autoInstallOnAppQuit: false,
  allowPrerelease: false,
  allowDowngrade: false,
  logger: null,
  on: () => undefined,
  checkForUpdates: () => Promise.resolve(null),
  downloadUpdate: () => Promise.reject(new Error('updates are disabled on the server')),
  quitAndInstall: () => undefined
}

/**
 * Composition root of the headless server: the same core as the desktop (`createAppCore`),
 * with server ports in place of Electron's — JSON logs on stdout, the vault keyed by
 * `/config/master_key`, only the video tools installed in the image, no auto-update, no native
 * notifications — exposed over HTTP + SSE.
 */
export async function bootServer(o: BootOptions): Promise<RunningServer> {
  const { config } = o
  const env = o.env ?? process.env
  const { paths } = config

  const events = createEventBus({
    onListenerError: (err, channel) => logger.http.error(`event listener failed: ${channel}`, err)
  })
  const sink = new NodeLogSink({
    file: paths.logFile,
    keep: LOG_FILES_KEPT,
    maxBytes: MAX_LOG_BYTES,
    level: config.logLevel,
    redactor,
    emitEntries: (batch) => events.emit('logs:entry', batch),
    stdout: o.stdout
  })
  setLogSink(sink)
  logger.app.info(`BakaSub server ${o.version} starting (data: ${paths.root})`)

  for (const dir of [paths.root, paths.cache, paths.bin]) mkdirSync(dir, { recursive: true })

  const master = ensureMasterKey(paths.config)
  redactor.add(master?.key)
  if (master?.from === 'generated')
    logger.app.warn(
      `vault master key generated in ${master.file}: back this file up, without it the saved API keys are lost`
    )
  else if (master) logger.app.info(`vault master key loaded from ${master.file}`)
  else
    logger.app.warn(
      `no ${paths.config} folder: secrets are stored with protection "none" (readable by anyone with the database)`
    )

  const shutdown = new ShutdownCoordinator()
  try {
    const core = await createAppCore({
      paths: {
        database: paths.database,
        migrations: paths.migrations,
        cache: paths.cache,
        bin: paths.bin
      },
      events,
      shutdown,
      safeStorage: master ? new MasterKeyStorage(master.key) : null,
      appVersion: o.version,
      systemLocale: () => env['LANG'] ?? 'en',
      sevenZipPath: path7za,
      // The image ships ffmpeg and mkvtoolnix: the server only uses the installed ones.
      sidecarMode: 'system',
      consent: refuseDownloads,
      // The env floor wins over the setting: `BAKASUB_LOG_LEVEL=debug` stays verbose.
      setLogLevel: (level) => sink.setLevel(config.logLevel === 'debug' ? 'debug' : level),
      integrationsEnabled: true,
      logs: { file: () => paths.logFile, keep: LOG_FILES_KEPT },
      env
    })
    await core.start()

    const appUpdate = new AppUpdater({
      updater: inertUpdater,
      newCancelToken: () => ({ cancel: () => undefined }),
      currentVersion: o.version,
      isPackaged: true,
      platform: process.platform,
      appImagePath: undefined,
      disabledReason: 'server mode (update the container image instead)',
      emit: (status) => events.emit('app:update-state', status),
      hasActiveJobs: () => core.jobs.jobs.isBusy(),
      shutdown: () => shutdown.run(),
      abort: () => process.exit(1),
      log: logger.app
    })
    const info: AppInfo = {
      name: 'BakaSub',
      version: o.version,
      isDev: false,
      platform: process.platform,
      arch: process.arch,
      electron: '',
      userDataPath: paths.root,
      integrationsEnabled: true
    }
    const operations = core.operations({
      appInfo: { get: () => info },
      appUpdate,
      autoCheck: { onboardingFinished: () => undefined },
      logs: {
        file: () => paths.logFile,
        keep: LOG_FILES_KEPT,
        watch: (on) => sink.stream.watch(on),
        renderer: logger.renderer
      },
      opener: headlessOpener
    })

    const mediaDirs = config.mediaDirs ?? (await detectMountedVolumes())
    if (!mediaDirs.length)
      logger.app.warn('no media volume mounted: mount a folder into the container to pick files')
    else logger.app.info(`media volumes: ${mediaDirs.join(', ')}`)
    const volumes = await VolumeRoots.open(mediaDirs)
    for (const dir of volumes.missing)
      logger.app.warn(`media folder ${dir} does not exist: it is not offered in the web UI`)
    const roots = volumes.roots
    // OpenSubtitles downloads live under /data: accepted as subtitle inputs only (path-policy.ts).
    const subtitleCache = new SubtitleCacheRoot(join(paths.cache, OPENSUBTITLES_CACHE_DIR))

    const authFile = join(paths.config, AUTH_CONFIG_FILE)
    const { store: access, created } = await AuthConfigStore.open(authFile)
    redactor.add(access.sessionSecret)
    if (created) logger.app.info(`web access settings created in ${authFile}`)
    const revokedFile = join(paths.config, REVOKED_SESSIONS_FILE)
    const { store: revokedSessions, unreadable } = await RevokedSessions.open(revokedFile)
    if (unreadable) {
      // The browsers that signed out are unknown: refuse every session issued so far.
      await access.signOutEverywhere(Date.now())
      logger.app.warn(`${revokedFile} could not be read: every browser was signed out`)
      // Replaced by an empty list, so the next boot does not sign everyone out again.
      await revokedSessions
        .flush()
        .catch((err: Error) => logger.app.warn(`could not rewrite ${revokedFile}: ${err.message}`))
    }
    const settings = access.settings()
    // Only in memory and in the log: a restart before setup prints a new one.
    const setupCode = settings ? null : generateSetupCode()
    if (!settings)
      logger.app.warn(
        `web access not set up: open the web UI and enter the setup code ${setupCode}`
      )
    else
      logger.app.info(
        `web access: ${settings.method}${settings.method === 'forms' && settings.required === 'disabledForLocalAddresses' ? ' (not asked from local addresses)' : ''}`
      )

    const readRoutes = createApiV1Routes({
      version: o.version,
      jobs: core.jobs.jobs,
      memory: core.memory,
      events,
      dbPing: async () => {
        try {
          await core.database.db.get(sql`SELECT 1 AS ok`)
          return true
        } catch {
          return false
        }
      }
    })

    const http = createHttpServer({
      operations,
      events,
      onNoStreams: () => sink.stream.reset(),
      version: o.version,
      log: logger.http,
      context: (body) => ({
        files: selectionPicker(roots, selectionOf(body)),
        checkPaths: (channel, payload) =>
          assertAllowedPaths(channel, payload, roots, subtitleCache),
        confinePath: (path) => roots.resolve(path)
      }),
      auth: {
        access,
        getReadApiKey: () => core.vault.get('server.apiKey'),
        revokedSessions,
        setupCode
      },
      heartbeatMs: o.heartbeatMs,
      trustProxy: config.trustProxy,
      allowedHosts: config.allowedHosts,
      readRoutes,
      routes: (app) =>
        registerWebRoutes(app, {
          webDir: config.webDir,
          roots,
          artwork: core.mediaContext.artwork,
          arrArtwork: core.arrArtwork,
          presets: core.jobs.presets,
          logs: { file: () => paths.logFile, keep: LOG_FILES_KEPT },
          log: logger.http
        })
    })
    // Last registered => first disposed: stop taking requests and end the SSE streams before
    // the jobs are aborted.
    shutdown.register('http', () => http.close())
    await http.listen({ host: config.host, port: config.port })
    const address = http.server.address() as AddressInfo
    const host = address.family === 'IPv6' ? `[${address.address}]` : address.address
    const url = `http://${host}:${address.port}`
    logger.app.info(`listening on ${url}`)
    core.checkTools()

    return { http, url, shutdown, close: () => shutdown.run() }
  } catch (err) {
    // Whatever opened (database, sidecars) is released before the failure propagates.
    await shutdown.run().catch(() => undefined)
    throw err
  }
}
