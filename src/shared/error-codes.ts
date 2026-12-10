/** Stable domain error codes (`AppError`): the UI translates by code, never by message. */
export const APP_ERROR_CODES = [
  'NETWORK',
  'INVALID_MANIFEST',
  'CHECKSUM_MISMATCH',
  'EXTRACT_FAILED',
  'PROBE_FAILED',
  'PROCESS_TIMEOUT',
  'UNSUPPORTED_PLATFORM',
  'SIDECAR_BUSY',
  'SIDECAR_MISSING',
  'FFMPEG_MISSING',
  'UNKNOWN_TOOL',
  'CANCELLED',
  'MEMORY_BUSY',
  'LLM_AUTH',
  'LLM_CREDITS',
  'LLM_BAD_REQUEST',
  'LLM_UNAVAILABLE',
  'LLM_DAILY_LIMIT',
  'LLM_UNKNOWN_MODEL',
  'LLM_TOO_MANY_FAILURES',
  /** Model reasoning exhausted `max_tokens` even with the expanded budget. */
  'LLM_REASONING_BUDGET',
  'LLM_NO_ENDPOINT',
  'INVALID_PATH',
  /** Source directory (where outputs are written) is not writable. */
  'OUTPUT_NOT_WRITABLE',
  /** Target file to replace is open in another program (Windows). */
  'FILE_IN_USE',
  'DISK_FULL',
  'PRESET_NOT_FOUND',
  'PRESET_IN_USE',
  'PRESET_NAME_TAKEN',
  'PRESET_READ_ONLY',
  'MODEL_NOT_SET',
  'INVALID_PRESET_FILE',
  'INVALID_INPUT',
  'JOB_NOT_FOUND',
  'JOB_INVALID_STATE',
  /** Job was archived (removed from Queue) and can no longer be resumed. */
  'JOB_ARCHIVED',
  'BATCH_NOT_FOUND',
  'MEDIA_TOOL_FAILED',
  'INVALID_SUBTITLE',
  /** Selected subtitle cleanup would strip every dialogue line. */
  'CLEANUP_REMOVED_ALL',
  'SETTINGS_CONFLICT',
  'TARGET_LANG_NOT_SET',
  'TMDB_AUTH',
  'TMDB_KEY_MISSING',
  'OPENSUBTITLES_AUTH',
  'OPENSUBTITLES_KEY_MISSING',
  'OPENSUBTITLES_QUOTA',
  'OPENSUBTITLES_UNAVAILABLE',
  'JELLYFIN_DISABLED',
  'JELLYFIN_UNCONFIGURED',
  'JELLYFIN_AUTH',
  'JELLYFIN_UNREACHABLE',
  'JELLYFIN_TIMEOUT',
  'JELLYFIN_HTTP',
  'BAZARR_DISABLED',
  'BAZARR_UNCONFIGURED',
  'BAZARR_AUTH',
  'BAZARR_UNREACHABLE',
  'BAZARR_TIMEOUT',
  'BAZARR_HTTP',
  'SONARR_DISABLED',
  'SONARR_UNCONFIGURED',
  'SONARR_AUTH',
  'SONARR_UNREACHABLE',
  'SONARR_TIMEOUT',
  'SONARR_UNSUPPORTED_VERSION',
  'SONARR_HTTP',
  'RADARR_DISABLED',
  'RADARR_UNCONFIGURED',
  'RADARR_AUTH',
  'RADARR_UNREACHABLE',
  'RADARR_TIMEOUT',
  'RADARR_UNSUPPORTED_VERSION',
  'RADARR_HTTP',
  'INTEGRATIONS_DISABLED',
  'URL_NOT_ALLOWED',
  'UPDATE_UNSUPPORTED',
  'UPDATE_NOT_READY',
  'UPDATE_JOBS_ACTIVE',
  /** Needs the desktop (native dialog, the OS shell): the server version has no such thing. */
  'NOT_AVAILABLE_ON_SERVER'
] as const
export type AppErrorCode = (typeof APP_ERROR_CODES)[number]

/**
 * Codes produced only by the transport layer: `createHandler` (IPC), `runOperation`, and the
 * web adapter when the server is unreachable (`SERVER_UNREACHABLE`).
 */
export const IPC_ERROR_CODES = [
  'UNAUTHORIZED',
  /** Web sign-in: wrong user name or password. */
  'INVALID_CREDENTIALS',
  /** Web setup was already finished (another browser got there first). */
  'SETUP_DONE',
  /** Web setup: the one-time code from the server log is wrong or missing. */
  'INVALID_SETUP_CODE',
  'FORBIDDEN',
  'RATE_LIMITED',
  'INTERNAL',
  'SERVER_UNREACHABLE'
] as const

/** All codes that can appear in `IpcError.code`. */
export const ERROR_CODES = [...APP_ERROR_CODES, ...IPC_ERROR_CODES] as const
export type ErrorCode = (typeof ERROR_CODES)[number]
