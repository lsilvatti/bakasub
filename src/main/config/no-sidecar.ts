import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

export const NO_SIDECAR_FLAG = '--no-sidecar'

/**
 * `--no-sidecar` (dev only): the app ignores mkvtoolnix/ffmpeg installed on the system and starts
 * with an empty tools folder, so the download can be tested. Ignored in a packaged build.
 */
export const wantsNoSidecar = (argv: readonly string[], packaged: boolean): boolean =>
  !packaged && argv.includes(NO_SIDECAR_FLAG)

/** A new, empty tools folder per launch: nothing downloaded in an earlier run is reused. */
export const noSidecarBinDir = (): string => mkdtempSync(join(tmpdir(), 'bakasub-no-sidecar-'))
