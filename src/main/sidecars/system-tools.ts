import type { SidecarLossReason } from '../../shared/ipc-contract'
import { findOnPath, programFilesDirs } from './path-lookup'
import { findVideoTool, meetsMinimum, parseToolVersion } from './tool-catalog'
import type { InspectOptions, ToolInspector } from './tool-inspector'
import type { Log } from './types'

export interface SystemToolFound {
  found: true
  /** Absolute path, as found in `PATH` (shims depend on it, so no `realpath`). */
  path: string
  version: string
  env: Record<string, string>
}

export interface SystemToolRejected {
  found: false
  reason: SidecarLossReason
  path: string | null
  /** Version read from a binary that is older than the minimum. */
  version: string | null
  minimumVersion: string
}

export type SystemDetection = SystemToolFound | SystemToolRejected

/**
 * Finds a video tool installed on the system and accepts it only if it runs, reports a version
 * and that version is recent enough. Free of `electron` and of the download manifest, so any
 * "use what is installed" mode can reuse it.
 */
export class SystemToolDetector {
  constructor(
    private readonly d: {
      platform: string
      env: NodeJS.ProcessEnv
      inspector: ToolInspector
      log: Log
      /** Dev `--no-sidecar`: act as if no tool were installed, to exercise the download. */
      ignoreInstalled?: boolean
    }
  ) {}

  /**
   * First acceptable candidate in `PATH`, then in the tool's standard install folder; otherwise
   * why the first candidate was refused.
   */
  async detect(name: string, opts: InspectOptions = {}): Promise<SystemDetection> {
    const tool = findVideoTool(name)
    if (this.d.ignoreInstalled) return this.reject('not-found', tool?.minSystemVersion)
    const installDirs = tool?.windowsInstallDir
      ? programFilesDirs(tool.windowsInstallDir, this.d)
      : []
    let rejected: SystemToolRejected | undefined
    for (const path of tool ? await findOnPath(name, this.d, installDirs) : []) {
      const result = await this.assess(name, path, opts)
      if (result.found) return result
      this.d.log.info(
        `${name} do sistema recusada (${result.reason}${result.version ? ` ${result.version}` : ''}): ${path}`
      )
      rejected ??= result
    }
    return rejected ?? this.reject('not-found', tool?.minSystemVersion)
  }

  /** The verdict on one specific file, whether or not it is in `PATH`. */
  async assess(name: string, path: string, opts: InspectOptions = {}): Promise<SystemDetection> {
    const minimum = findVideoTool(name)?.minSystemVersion
    const env = this.systemEnv()
    const probe = await this.d.inspector.inspect(name, path, env, opts)
    const version = probe.ran ? parseToolVersion(name, probe.output) : null
    if (!minimum || !version) return this.reject('not-running', minimum, path)
    if (!meetsMinimum(version, minimum)) return this.reject('too-old', minimum, path, version)
    return { found: true, path, version, env }
  }

  private reject(
    reason: SidecarLossReason,
    minimumVersion = '',
    path: string | null = null,
    version: string | null = null
  ): SystemToolRejected {
    return { found: false, reason, path, version, minimumVersion }
  }

  /**
   * System binaries must load the system libraries: when BakaSub itself runs as an AppImage, the
   * directories it added to `LD_LIBRARY_PATH` are removed.
   */
  private systemEnv(): Record<string, string> {
    const appDir = this.d.env['APPDIR']
    const libs = this.d.env['LD_LIBRARY_PATH']
    if (this.d.platform !== 'linux' || !appDir || !libs) return {}
    const kept = libs
      .split(':')
      .filter((dir) => dir && dir !== appDir && !dir.startsWith(`${appDir}/`))
    return { LD_LIBRARY_PATH: kept.join(':') }
  }
}
