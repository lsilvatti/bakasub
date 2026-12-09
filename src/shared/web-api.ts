/**
 * Contract between the web adapter of `window.api` (`src/renderer/src/web/`) and the headless
 * server (`src/server/http/`), for what the desktop does without a transport: native dialogs
 * become a browser of the mounted folders, and `bakasub-media:` artwork becomes an HTTP route.
 * No dependencies: the renderer and the server both import it.
 */

/** `GET /api/auth/session`: what the browser must show (`AuthSessionInfo`). */
export const AUTH_SESSION_PATH = '/api/auth/session'
/** `POST /api/auth/setup`: first access only, chooses the method (`AuthSetupInput`). */
export const AUTH_SETUP_PATH = '/api/auth/setup'
/** `POST /api/auth/login`: exchanges user and password (`AuthLoginInput`) for a session cookie. */
export const AUTH_LOGIN_PATH = '/api/auth/login'
/** `POST /api/auth/logout`: revokes the current web session and clears the cookie. */
export const AUTH_LOGOUT_PATH = '/api/auth/logout'
/**
 * `POST /api/auth/logout-all`: signs every browser out (saved in `auth.json`, so a restart keeps
 * it) and gives the caller a new session. UI session only; `409` without sign-in.
 */
export const AUTH_LOGOUT_ALL_PATH = '/api/auth/logout-all'
/** `GET` / `PUT /api/auth/config`: the access settings (`AuthSettings` / `AuthConfigInput`). */
export const AUTH_CONFIG_PATH = '/api/auth/config'

/** `none` = no sign-in; `forms` = sign-in page with a user name and a password. */
export type AuthMethod = 'none' | 'forms'
/** `disabledForLocalAddresses` = no sign-in from the home network (private and loopback IPs). */
export type AuthRequired = 'enabled' | 'disabledForLocalAddresses'

export interface AuthSettings {
  method: AuthMethod
  required: AuthRequired
  username: string | null
}

export interface AuthSessionInfo {
  /** This browser may use the UI (signed in, method `none`, or a local address when allowed). */
  authenticated: boolean
  /** Nobody chose the method yet: the UI shows the setup screen. */
  setupRequired: boolean
  /** `null` while setup is required. */
  method: AuthMethod | null
}

export interface AuthLoginInput {
  username: string
  password: string
}

export interface AuthConfigInput {
  method: AuthMethod
  required: AuthRequired
  username?: string
  /** Omitted = keep the saved password. */
  password?: string
  /**
   * The saved password, required by `PUT /api/auth/config` while the method is `forms` (wrong or
   * missing: 401 `INVALID_CREDENTIALS`, counted in the sign-in limit). Not sent by setup.
   */
  currentPassword?: string
}

/**
 * What the setup screen sends: the same as Settings, with no current password, plus the
 * one-time code the server prints in its log (wrong or missing: 401 `INVALID_SETUP_CODE`,
 * counted in the sign-in limit).
 */
export type AuthSetupInput = Omit<AuthConfigInput, 'currentPassword'> & { setupCode: string }

/** Shortest password accepted by setup and Settings. */
export const AUTH_PASSWORD_MIN_LENGTH = 8

/** `POST /api/invoke/<channel>`: the operations registry, same envelope as IPC. */
export const INVOKE_PATH = '/api/invoke/'
/** `GET /api/events`: the event bus as Server-Sent Events. */
export const EVENTS_PATH = '/api/events'
/**
 * `GET /api/fs/list[?path=&show=&query=]`: one folder of the mounted roots (`VolumeListing`);
 * `query` keeps only the names containing it (before the entry cap).
 */
export const FS_LIST_PATH = '/api/fs/list'
/**
 * `GET /artwork/tmdb/<size>/<file>` and `GET /artwork/(sonarr|radarr)/<id>/(poster|fanart)`:
 * the web twin of `bakasub-media://...`.
 */
export const ARTWORK_PATH = '/artwork/'
/** `POST /api/presets/export`: downloads the exported preset JSON without writing on the server. */
export const PRESETS_EXPORT_PATH = '/api/presets/export'
/** `POST /api/presets/import`: imports uploaded preset JSON validated by `PresetService`. */
export const PRESETS_IMPORT_PATH = '/api/presets/import'
/** `GET /api/logs/export`: downloads the redacted log files without writing on the server. */
export const LOGS_EXPORT_PATH = '/api/logs/export'

/** Size limit (1 MiB) shared between the desktop file guard, browser check and upload route. */
export const MAX_PRESET_FILE_BYTES = 1024 * 1024

const ARTWORK_SCHEME = 'bakasub-media://'

/**
 * Body field the web adapter adds to `dialog:open-files` (paths) and `dialog:open-folder`
 * (one path): what the person picked in the volume browser. The
 * server's picker re-checks it against the roots; the operation then validates it as usual.
 */
export const SELECTION_FIELD = 'selection'

/** Which files a listing shows besides folders. `none` = folders only. */
export type VolumeShow = 'media' | 'subtitle' | 'any' | 'none'

export interface VolumeEntry {
  name: string
  /** Absolute path on the server, as the operations expect it. */
  path: string
  kind: 'folder' | 'file'
  /** Bytes; files only. */
  size?: number
}

export interface VolumeListing {
  /** `null` = the list of roots (the mounted media volumes). */
  path: string | null
  /** Folder above, `null` at a root (going up leads to the roots). */
  parent: string | null
  /** Root this folder belongs to. */
  root: string | null
  entries: VolumeEntry[]
  /** More entries than the server lists in one folder. */
  truncated: boolean
  /** The folder accepts new files (output folder). */
  writable: boolean
}

/** `bakasub-media://tmdb/w342/x.jpg` -> `/artwork/tmdb/w342/x.jpg`; anything else unchanged. */
export function webArtworkUrl(url: string): string {
  return url.startsWith(ARTWORK_SCHEME) ? ARTWORK_PATH + url.slice(ARTWORK_SCHEME.length) : url
}

/** `/artwork/tmdb/w342/x.jpg` -> `bakasub-media://tmdb/w342/x.jpg` (the server's parser). */
export function artworkUrlFromPath(path: string): string {
  return ARTWORK_SCHEME + path.slice(ARTWORK_PATH.length)
}
