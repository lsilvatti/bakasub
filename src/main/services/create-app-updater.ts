import { app } from 'electron'
import { autoUpdater, CancellationToken } from 'electron-updater'
import type { EventBus } from '../events/event-bus'
import { logger } from '../logging/logger'
import { shutdown } from './shutdown-coordinator'
import type { AppUpdateStatus } from '../../shared/ipc-contract'
import { AppUpdater, type UpdaterLike } from './app-updater'

/** Liga o `AppUpdater` ao electron-updater real. Só o composition root importa este arquivo. */
export function createAppUpdater(deps: {
  hasActiveJobs: () => boolean
  events: Pick<EventBus, 'emit'>
  /** Cada transição, além do renderer (ex.: notificação nativa de versão nova). */
  onStatus?: (status: AppUpdateStatus) => void
}): AppUpdater {
  return new AppUpdater({
    updater: autoUpdater as unknown as UpdaterLike,
    newCancelToken: () => new CancellationToken(),
    currentVersion: app.getVersion(),
    isPackaged: app.isPackaged,
    platform: process.platform,
    appImagePath: process.env['APPIMAGE'],
    emit: (status) => {
      deps.events.emit('app:update-state', status)
      deps.onStatus?.(status)
    },
    hasActiveJobs: deps.hasActiveJobs,
    shutdown: () => shutdown.run(),
    abort: () => app.exit(1),
    log: logger.app
  })
}
