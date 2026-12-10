import { app } from 'electron'
import { join } from 'node:path'

/**
 * Everything lives under `app.getPath('userData')`: `<appData>/bakasub` when packaged,
 * `<appData>/bakasub-dev` in dev (`!isPackaged`), overridable via `BAKASUB_USER_DATA`.
 * Resolved by `bootstrap/user-data.ts` (first import in main; see `config/user-data-dir.ts`).
 * The install directory is never written to: AppImages are read-only and Windows per-user
 * installs are not guaranteed to be writable.
 */
export const paths = {
  userData: (): string => app.getPath('userData'),
  logs: (): string => join(app.getPath('userData'), 'logs'),
  bin: (): string => join(app.getPath('userData'), 'bin'),
  cache: (): string => join(app.getPath('userData'), 'cache'),
  database: (): string => join(app.getPath('userData'), 'bakasub.db'),
  migrations: (): string =>
    app.isPackaged ? join(process.resourcesPath, 'drizzle') : join(app.getAppPath(), 'drizzle')
}
