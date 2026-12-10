import type { ErrorCode } from '@shared/error-codes'

/** One message per error code. The type makes a missing code a compile error. */
const codes = {
  NETWORK: 'Could not reach the server. Check your internet connection and try again.',
  INVALID_MANIFEST: 'The download list for the tools is invalid. Try again later.',
  CHECKSUM_MISMATCH:
    'The downloaded file did not pass the integrity check and was discarded. Install it again.',
  EXTRACT_FAILED: 'The downloaded tool could not be unpacked. Install it again.',
  PROBE_FAILED: 'The installed tool did not start. Reinstall it from Settings.',
  PROCESS_TIMEOUT: 'A video tool took too long and was stopped. Try again.',
  UNSUPPORTED_PLATFORM: 'This tool is not available for your system.',
  SIDECAR_BUSY: 'The video tools are already being installed. Wait for them to finish.',
  SIDECAR_MISSING:
    'mkvtoolnix is not installed. Install it in Settings → Advanced → Video tools.',
  FFMPEG_MISSING:
    'ffmpeg was not found. It is needed to extract subtitles from MP4. Download it in Settings → Advanced → Video tools, or install it on your system.',
  UNKNOWN_TOOL: 'Unknown tool. Try again. If it keeps happening, check Settings → About → Open logs.',
  CANCELLED: 'Cancelled.',
  MEMORY_BUSY: 'The translation cache is busy. Try again when the running jobs finish.',
  LLM_AUTH: 'OpenRouter rejected the API key. Check it in Settings.',
  LLM_CREDITS: 'Your OpenRouter credits ran out. Add credits and retry the job.',
  LLM_BAD_REQUEST: 'The model rejected the request. Try another model.',
  LLM_UNAVAILABLE: 'The model is unavailable right now. Retry later or pick another model.',
  LLM_DAILY_LIMIT:
    'You reached the daily limit for free models. Translated lines are saved, so retry later to continue.',
  LLM_UNKNOWN_MODEL: 'This model is no longer available on OpenRouter. Pick another one.',
  LLM_TOO_MANY_FAILURES: 'Too many lines failed to translate. Try another model or preset.',
  LLM_NO_ENDPOINT:
    'No provider accepted this model under your OpenRouter privacy settings. Review them there or pick another model.',
  LLM_REASONING_BUDGET:
    'The model hit its internal limit before it produced a translation. Pick another model.',
  INVALID_PATH: 'This file or folder cannot be used. Choose it again.',
  OUTPUT_NOT_WRITABLE:
    'BakaSub cannot write in the folder of this file. Files are saved next to the source, so allow writing to that folder.',
  FILE_IN_USE:
    'Another program is using the video, so it could not be replaced. Close it (a player, for example) and retry.',
  DISK_FULL: 'Not enough free disk space next to the source file. Free up space and retry.',
  PRESET_NOT_FOUND: 'This preset no longer exists. Choose another one.',
  PRESET_IN_USE:
    'A queued or running job uses this preset. Wait for it to finish or cancel the job.',
  PRESET_NAME_TAKEN: 'A preset with this name already exists. Use another name.',
  PRESET_READ_ONLY: 'Built-in presets cannot be changed. Duplicate it to edit a copy.',
  MODEL_NOT_SET: 'Choose a model first. In Models, add one to favorites and make it the default.',
  INVALID_PRESET_FILE: 'This is not a BakaSub presets file. Choose a .json exported by the app.',
  INVALID_INPUT: 'Some of the information is not valid. Check what you entered and try again.',
  JOB_NOT_FOUND: 'This job no longer exists. Check the Queue.',
  JOB_INVALID_STATE:
    'This action is not available for the job right now. Check its status in the Queue.',
  JOB_ARCHIVED: 'This job was archived and cannot run again. Start it again from its file.',
  BATCH_NOT_FOUND: 'This batch no longer exists. Check the Queue.',
  MEDIA_TOOL_FAILED:
    'mkvtoolnix could not process this file. Try again, or check that the file plays. If it keeps failing, see Settings → About → Open logs.',
  INVALID_SUBTITLE: 'This subtitle file could not be read. Choose another file.',
  CLEANUP_REMOVED_ALL:
    'Cleanup would remove every line of this subtitle. Create the job again with fewer cleanup options.',
  SETTINGS_CONFLICT:
    'The default model and language must stay in your lists. Pick another default before removing it.',
  TARGET_LANG_NOT_SET:
    'Choose a target language first. Add one in Settings → Translation and make it the default.',
  TMDB_AUTH: 'TMDB rejected the key. Check it in Settings.',
  TMDB_KEY_MISSING: 'Add a TMDB key in Settings to look up movies and series. It is optional.',
  OPENSUBTITLES_AUTH:
    'OpenSubtitles rejected the API key or the account. Check them in Settings (the account takes your username, not your email).',
  OPENSUBTITLES_KEY_MISSING: 'Add an OpenSubtitles API key in Settings to search for subtitles.',
  OPENSUBTITLES_QUOTA:
    'You reached today’s OpenSubtitles download limit. Try tomorrow, or sign in to your account in Settings to raise it.',
  OPENSUBTITLES_UNAVAILABLE: 'OpenSubtitles is down right now. Try again later.',
  JELLYFIN_DISABLED: 'Jellyfin integration is turned off. Turn it on in Settings → Integrations.',
  JELLYFIN_UNCONFIGURED: 'Add the Jellyfin server URL and API key in Settings → Integrations.',
  JELLYFIN_AUTH: 'Jellyfin rejected the API key. Check it in Settings → Integrations.',
  JELLYFIN_UNREACHABLE:
    'Could not reach the Jellyfin server. Check the URL and whether it is running.',
  JELLYFIN_TIMEOUT: 'Jellyfin took too long to respond. Check the server and try again.',
  JELLYFIN_HTTP:
    'Jellyfin returned an unexpected error. Try again. If it keeps happening, check Jellyfin and Settings → About → Open logs.',
  BAZARR_DISABLED: 'Bazarr integration is turned off. Turn it on in Settings → Integrations.',
  BAZARR_UNCONFIGURED: 'Add the Bazarr server URL and API key in Settings → Integrations.',
  BAZARR_AUTH: 'Bazarr rejected the API key. Check it in Settings → Integrations.',
  BAZARR_UNREACHABLE: 'Could not reach the Bazarr server. Check the URL and whether it is running.',
  BAZARR_TIMEOUT: 'Bazarr took too long to respond. Check the server and try again.',
  BAZARR_HTTP:
    'Bazarr returned an unexpected error. Try again. If it keeps happening, check Bazarr and Settings → About → Open logs.',
  SONARR_DISABLED: 'Sonarr integration is turned off. Turn it on in Settings → Integrations.',
  SONARR_UNCONFIGURED: 'Add the Sonarr server URL and API key in Settings → Integrations.',
  SONARR_AUTH: 'Sonarr rejected the API key. Check it in Settings → Integrations.',
  SONARR_UNREACHABLE: 'Could not reach the Sonarr server. Check the URL and whether it is running.',
  SONARR_TIMEOUT: 'Sonarr took too long to respond. Check the server and try again.',
  SONARR_UNSUPPORTED_VERSION: 'Sonarr must be version 3 or newer. Update Sonarr and try again.',
  SONARR_HTTP:
    'Sonarr returned an unexpected error. Try again. If it keeps happening, check Sonarr and Settings → About → Open logs.',
  RADARR_DISABLED: 'Radarr integration is turned off. Turn it on in Settings → Integrations.',
  RADARR_UNCONFIGURED: 'Add the Radarr server URL and API key in Settings → Integrations.',
  RADARR_AUTH: 'Radarr rejected the API key. Check it in Settings → Integrations.',
  RADARR_UNREACHABLE: 'Could not reach the Radarr server. Check the URL and whether it is running.',
  RADARR_TIMEOUT: 'Radarr took too long to respond. Check the server and try again.',
  RADARR_UNSUPPORTED_VERSION: 'Radarr must be version 3 or newer. Update Radarr and try again.',
  RADARR_HTTP:
    'Radarr returned an unexpected error. Try again. If it keeps happening, check Radarr and Settings → About → Open logs.',
  INTEGRATIONS_DISABLED: 'Integrations are disabled in this build.',
  URL_NOT_ALLOWED: 'This link cannot be opened from BakaSub.',
  UPDATE_UNSUPPORTED:
    'Updates are only installed on an AppImage or the Windows installer. Get the new version from the download page.',
  UPDATE_NOT_READY: 'No update is ready to install. Check for updates in Settings → About.',
  UPDATE_JOBS_ACTIVE: 'Jobs are running. Confirm to interrupt them and install the update.',
  NOT_AVAILABLE_ON_SERVER: 'This is only available in the desktop app.',
  UNAUTHORIZED: 'Your session ended. Sign in again.',
  INVALID_CREDENTIALS: 'Wrong user name or password.',
  SETUP_DONE: 'Access is already set up. Reload the page to sign in.',
  INVALID_SETUP_CODE: 'Wrong setup code. Copy it again from the server log.',
  FORBIDDEN: 'The request was blocked. Reload BakaSub.',
  RATE_LIMITED: 'Too many failed attempts. Wait a moment and try again.',
  INTERNAL:
    'Something went wrong inside BakaSub. Try again. If it keeps happening, check Settings → About → Open logs.',
  SERVER_UNREACHABLE: 'The BakaSub server did not answer. Check that it is running and try again.'
} satisfies Record<ErrorCode, string>

export const errors = {
  ...codes,
  // Docker: the server never downloads tools and Settings has no install button.
  SIDECAR_MISSING_web:
    'The server has no compatible mkvtoolnix. Install it in the container image or on the server PATH, then restart.',
  FFMPEG_MISSING_web:
    'The server has no compatible ffmpeg. Install it in the container image or on the server PATH, then restart.',
  unexpected:
    'Something went wrong. Try again. If it keeps happening, check Settings → About → Open logs.',
  unknown:
    'Something went wrong ({{code}}). Try again. If it keeps happening, check Settings → About → Open logs.'
}
