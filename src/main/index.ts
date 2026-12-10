// Must stay first: points userData at the right folder before anything reads it.
import './bootstrap/user-data'
import { app, BrowserWindow, dialog, protocol, safeStorage } from 'electron'
import { electronApp, optimizer } from '@electron-toolkit/utils'
import {
  initLogger,
  LOG_FILES_KEPT,
  logFile,
  setLogLevel,
  watchLogs
} from './logging/electron-logger'
import { logger } from './logging/logger'
import { artworkProtocolHandler } from './media-context/artwork-protocol'
import { createEventBus } from './events/event-bus'
import { forwardToRenderers } from './ipc/events'
import { registerIpc } from './ipc/register'
import { electronOpener } from './platform/electron-ports'
import { paths } from './config/paths'
import { appUserModelId } from './config/app-identity'
import { createAppCore } from './bootstrap/create-app-core'
import { scheduleAutoCheck } from './services/app-updater'
import { isOnboarded } from '../shared/onboarding'
import { createAppUpdater } from './services/create-app-updater'
import { inAppConsent } from './services/sidecar-consent'
import { uiLanguage } from './services/ui-language'
import { rm } from 'node:fs/promises'
import { path7za } from '7zip-bin'
import { noSidecarBinDir, wantsNoSidecar } from './config/no-sidecar'
import {
  DESKTOP_INTEGRATIONS_ENV,
  resolveDesktopIntegrationsEnabled
} from './config/desktop-integrations'
import { AppInfoService } from './services/app-info.service'
import { bootFailureMessage } from './services/boot-failure'
import { shutdown } from './services/shutdown-coordinator'
import { createMainWindow } from './window/create-main-window'
import { ActivityNotifier } from './notifications/activity-notifier'
import { createNotificationService } from './notifications/create-notifications'

// Push events: modules emit on the bus; the Electron adapter forwards them to every window.
const events = createEventBus({
  onListenerError: (err, channel) => logger.ipc.error(`event listener failed: ${channel}`, err)
})
forwardToRenderers(events)

initLogger({ emitEntries: (batch) => events.emit('logs:entry', batch) })

// TMDB artwork, served from the disk cache (CSP: `img-src bakasub-media:`). Must be registered
// before `ready`.
protocol.registerSchemesAsPrivileged([
  { scheme: 'bakasub-media', privileges: { standard: true, secure: true, supportFetchAPI: true } }
])

// Dev only (`npm run dev:no-sidecar`): no system tool and an empty tools folder, so the download
// flow can be tested on a machine that already has mkvtoolnix and ffmpeg.
const noSidecar = wantsNoSidecar(process.argv, app.isPackaged)
if (noSidecar) logger.app.warn('--no-sidecar: system video tools ignored, temporary tools folder')

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app
    .whenReady()
    .then(async () => {
      electronApp.setAppUserModelId(appUserModelId(app.isPackaged))
      app.on('browser-window-created', (_, window) => optimizer.watchWindowShortcuts(window))
      let mainWindow: BrowserWindow | null = null
      const openMainWindow = (): BrowserWindow => (mainWindow = createMainWindow())

      const binDir = noSidecar ? noSidecarBinDir() : paths.bin()
      // Registered before the core => disposed after the sidecars stop using it.
      if (noSidecar)
        shutdown.register('no-sidecar-bin', () => rm(binDir, { recursive: true, force: true }))
      const integrationsEnabled = resolveDesktopIntegrationsEnabled(process.env)
      if (integrationsEnabled) {
        logger.app.info(`desktop integrations enabled via ${DESKTOP_INTEGRATIONS_ENV}`)
      }
      const core = await createAppCore({
        paths: {
          database: paths.database(),
          migrations: paths.migrations(),
          cache: paths.cache(),
          bin: binDir
        },
        events,
        shutdown,
        safeStorage,
        appVersion: app.getVersion(),
        systemLocale: () => app.getLocale(),
        // 7za must live outside the asar archive (see asarUnpack).
        sevenZipPath: path7za.replace(/app\.asar([\\/])/, 'app.asar.unpacked$1'),
        consent: inAppConsent,
        ignoreSystemTools: noSidecar,
        integrationsEnabled,
        // Job events only start after `core.start()` below, when `notifier` is already initialized.
        onJobEvent: (e) => notifier.onJobEvent(e),
        setLogLevel,
        logs: { file: logFile, keep: LOG_FILES_KEPT }
      })
      const { jobs: jobModule, vault } = core
      protocol.handle(
        'bakasub-media',
        artworkProtocolHandler(
          core.mediaContext.artwork,
          integrationsEnabled ? core.arrArtwork : undefined
        )
      )

      const notifier = new ActivityNotifier({
        notify: (req) => notifications.notify(req),
        getJob: (id) => jobModule.jobs.get(id),
        getBatch: (id) => jobModule.batches.get(id),
        language: core.language,
        log: logger.app
      })
      const notifications = createNotificationService({
        mainWindow: () => mainWindow,
        createWindow: openMainWindow,
        setting: (key) => jobModule.settings.get(key),
        log: logger.app
      })
      if (!notifications.isSupported()) logger.app.info('native notifications not supported')
      // Registered last => disposed first: aborts jobs and child processes before tearing down
      // sidecars, Job Memory, and the database.
      await core.start()

      const appUpdate = createAppUpdater({
        hasActiveJobs: () => jobModule.jobs.isBusy(),
        events,
        onStatus: (status) => notifier.onUpdateStatus(status)
      })
      // Evaluated at boot: on first run the wizard opens and update checks wait until onboarding finishes.
      const autoCheck = scheduleAutoCheck(appUpdate, {
        enabled: () => jobModule.settings.get('updates.autoCheck'),
        onboarded: async () =>
          isOnboarded({
            apiKeyPresent: await vault.has('openrouter.apiKey'),
            defaultModel: await jobModule.settings.get('translation.defaultModel'),
            defaultTargetLang: await jobModule.settings.get('translation.defaultTargetLang')
          }),
        log: logger.app
      })
      const operations = core.operations({
        appInfo: new AppInfoService({ integrationsEnabled }),
        appUpdate,
        autoCheck,
        logs: { file: logFile, keep: LOG_FILES_KEPT, watch: watchLogs, renderer: logger.renderer },
        opener: electronOpener
      })
      registerIpc(operations)
      openMainWindow()
      // Log each tool's source, path, and version on boot without blocking window creation.
      core.checkTools()

      app.on('activate', () => {
        if (BrowserWindow.getAllWindows().length === 0) openMainWindow()
      })
    })
    // Startup failures used to become an unhandled rejection and a windowless app.
    .catch(async (err: unknown) => {
      logger.app.error('startup failed', err)
      const m = bootFailureMessage(err, {
        packaged: app.isPackaged,
        // The database may be what failed: the system locale, not the saved setting.
        lang: uiLanguage(null, app.getLocale()),
        dbPath: paths.database(),
        logPath: logFile()
      })
      dialog.showErrorBox(m.title, m.body)
      await shutdown.run().catch(() => undefined)
      app.exit(1)
    })

  app.on('second-instance', () => {
    const [win] = BrowserWindow.getAllWindows()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  // Graceful shutdown: defer quit until jobs, sidecars, and the DB are disposed.
  let shuttingDown = false
  app.on('before-quit', (event) => {
    if (shuttingDown) return
    event.preventDefault()
    shuttingDown = true
    void shutdown.run().finally(() => app.exit(0))
  })

  for (const sig of ['SIGINT', 'SIGTERM'] as const) {
    process.on(sig, () => {
      logger.app.info(`received ${sig}`)
      app.quit()
    })
  }
}
