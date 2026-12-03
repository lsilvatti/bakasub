import { AppError } from '../errors'
import type {
  SidecarDownloadPlan,
  SidecarInstallResult,
  SidecarReport,
  SidecarToolStatus
} from '../../shared/ipc-contract'
import type { SystemToolDetector, SystemToolRejected } from './system-tools'
import { findVideoTool, VIDEO_TOOLS } from './tool-catalog'
import type { Log, ResolvedSidecar, VideoToolManager } from './types'

/**
 * Mode `system` (the server container): the video tools come only from the system. No manifest,
 * no download, no extraction, no prune and no consent: the image is what provides them.
 */
export class SystemSidecarManager implements VideoToolManager {
  constructor(
    private readonly d: {
      system: SystemToolDetector
      /** A tool stopped being available since the last report. */
      emitChanged?(): void
      log: Log
    }
  ) {}

  /** Probes everything again; a required tool that is unusable is logged as an error. */
  async check(): Promise<SidecarReport> {
    const tools = await Promise.all(VIDEO_TOOLS.map((t) => this.toolStatus(t.name)))
    for (const t of tools) {
      this.d.log.info(
        `ferramenta de vídeo ${t.name}: origem=${t.source ?? 'nenhuma'} caminho=${t.path ?? '-'} versão=${t.installedVersion ?? '-'}`
      )
    }
    return {
      checkedAt: new Date().toISOString(),
      manifestUpdatedAt: '',
      offline: false,
      installDir: '',
      tools,
      ready: tools.every((t) => !t.required || t.state === 'ok')
    }
  }

  /** Same contract as the managed mode; the env is the system one (no extra `LD_LIBRARY_PATH`). */
  async resolve(name: string): Promise<ResolvedSidecar> {
    const system = await this.d.system.detect(name)
    if (system.found) {
      const { path, version, env } = system
      return { name, source: 'system', version, path, env }
    }
    this.d.emitChanged?.()
    throw systemToolError(name, system)
  }

  /** Nothing is ever downloaded in this mode. */
  plan(): Promise<SidecarDownloadPlan> {
    return Promise.resolve({ installDir: '', items: [] })
  }

  install(requested: string[]): Promise<SidecarInstallResult> {
    return Promise.reject(
      new AppError(
        'UNSUPPORTED_PLATFORM',
        `modo system: o app não baixa ferramentas; instale ${requested.join(', ')} na imagem ou no PATH`
      )
    )
  }

  cancel(): boolean {
    return false
  }

  /** Nothing was downloaded, so there is nothing to prune. */
  collectGarbage(): Promise<void> {
    return Promise.resolve()
  }

  /** No install to abort; spawned processes belong to the `ProcessRunner`. */
  dispose(): void {
    this.cancel()
  }

  /** A missing tool is `unsupported`: the interface offers no download for that state. */
  private async toolStatus(name: string): Promise<SidecarToolStatus> {
    const tool = findVideoTool(name)!
    const base = {
      name,
      required: tool.required,
      requiredVersion: tool.minSystemVersion,
      lost: null
    }
    const system = await this.d.system.detect(name, { fresh: true })
    if (system.found) {
      const { path, version } = system
      return { ...base, state: 'ok', source: 'system', path, installedVersion: version }
    }
    const message = systemToolError(name, system).message
    if (tool.required) this.d.log.error(message)
    else this.d.log.warn(message)
    return { ...base, state: 'unsupported', source: null, path: null, installedVersion: null }
  }
}

/** Says what is wrong and what to install, so whoever builds the image can act on it. */
export function systemToolError(name: string, rejected: SystemToolRejected): AppError {
  const pkg = findVideoTool(name)?.package ?? name
  const minimum = rejected.minimumVersion ? ` ${rejected.minimumVersion} ou mais recente` : ''
  const fix = `Instale o ${pkg}${minimum} na imagem ou no PATH (o servidor não baixa ferramentas).`
  const problem =
    rejected.reason === 'too-old'
      ? `${name} ${rejected.version} em ${rejected.path} é anterior à versão mínima ${rejected.minimumVersion}.`
      : rejected.reason === 'not-running'
        ? `${name} em ${rejected.path} não executou ou não informou a versão.`
        : `${name} não encontrado no PATH.`
  return new AppError('SIDECAR_MISSING', `${problem} ${fix}`)
}
