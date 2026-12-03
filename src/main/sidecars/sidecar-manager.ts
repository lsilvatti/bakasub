import { remote } from '../config/remote'
import { AppError } from '../errors'
import type {
  SidecarDownloadPlan,
  SidecarInstallFailure,
  SidecarInstallResult,
  SidecarLoss,
  SidecarProgress,
  SidecarReport,
  SidecarToolStatus
} from '../../shared/ipc-contract'
import { buildRuntimeEnv, resolveInside } from './binary-path'
import type { InstalledEntry, InstalledRegistry } from './installed-registry'
import type { LastUsedEntry, LastUsedStore } from './last-used-store'
import type { ManifestClient } from './manifest-client'
import {
  sidecarManifestSchema,
  type SidecarArtifact,
  type SidecarManifest,
  type SidecarToolManifest
} from './manifest.schema'
import { isFile } from './path-lookup'
import type { SidecarInstaller } from './sidecar-installer'
import type { SystemToolDetector } from './system-tools'
import { findVideoTool, VIDEO_TOOLS } from './tool-catalog'
import type { InspectOptions, ToolInspector } from './tool-inspector'
import type {
  ConsentGate,
  InstallUnit,
  Log,
  ResolvedSidecar,
  SidecarDirs,
  VideoToolManager
} from './types'

export class SidecarManager implements VideoToolManager {
  private active: AbortController | null = null

  constructor(
    private readonly d: {
      manifests: ManifestClient
      registry: InstalledRegistry
      installer: SidecarInstaller
      system: SystemToolDetector
      inspector: ToolInspector
      lastUsed: LastUsedStore
      consent: ConsentGate
      dirs: SidecarDirs
      platform: string
      arch: string
      emitProgress(p: SidecarProgress): void
      /** A tool stopped being available since the last report. */
      emitChanged?(): void
      log: Log
    }
  ) {}

  /**
   * Somente leitura/rede de metadados: NUNCA baixa binários. Sonda tudo de novo e funciona sem
   * manifesto, porque as ferramentas do sistema não dependem dele.
   */
  async check(): Promise<SidecarReport> {
    let manifest: SidecarManifest | null = null
    let offline = true
    try {
      const loaded = await this.loadManifest()
      manifest = loaded.data
      offline = loaded.offline
    } catch (err) {
      this.d.log.warn('manifesto de ferramentas indisponível', err)
    }
    const tools = await this.inspectTools(manifest)
    await this.describeLosses(tools)

    for (const t of tools) {
      this.d.log.info(
        `ferramenta de vídeo ${t.name}: origem=${t.source ?? 'nenhuma'} caminho=${t.path ?? '-'} versão=${t.installedVersion ?? '-'}`
      )
    }
    await this.d.lastUsed.record(
      Object.fromEntries(
        tools.flatMap((t) =>
          t.source && t.path ? [[t.name, { source: t.source, path: t.path }]] : []
        )
      )
    )

    return {
      checkedAt: new Date().toISOString(),
      manifestUpdatedAt: manifest?.updatedAt ?? '',
      offline,
      installDir: this.d.dirs.root,
      tools,
      ready: VIDEO_TOOLS.filter((v) => v.required).every(
        (v) => tools.find((t) => t.name === v.name)?.state === 'ok'
      )
    }
  }

  /**
   * Caminho + env para spawn, usado pelos serviços de ffmpeg/mkvtoolnix. Ordem: ferramenta do
   * sistema válida, depois a cópia baixada que ainda roda.
   */
  async resolve(name: string): Promise<ResolvedSidecar> {
    const system = await this.d.system.detect(name)
    if (system.found) {
      const { path, version, env } = system
      return { name, source: 'system', version, path, env }
    }
    const entry = (await this.d.registry.read())[name]
    const copy = entry && (await this.downloadedCopy(name, entry))
    if (copy) return { name, source: 'downloaded', ...copy }
    this.d.emitChanged?.()
    throw new AppError('SIDECAR_MISSING', `Sidecar não instalado: ${name}`)
  }

  /** One status per tool of the manifest, plus the ones only the app knows about. */
  private async inspectTools(manifest: SidecarManifest | null): Promise<SidecarToolStatus[]> {
    const installed = await this.d.registry.read()
    const listed = manifest?.tools ?? []
    const names = [...new Set([...listed, ...VIDEO_TOOLS].map((t) => t.name))]
    return Promise.all(
      names.map((name) =>
        this.toolStatus(
          name,
          listed.find((t) => t.name === name),
          installed[name]
        )
      )
    )
  }

  private async toolStatus(
    name: string,
    listed: SidecarToolManifest | undefined,
    entry: InstalledEntry | undefined
  ): Promise<SidecarToolStatus> {
    const known = findVideoTool(name)
    const base = {
      name,
      required: known?.required ?? false,
      requiredVersion: listed?.version ?? known?.minSystemVersion ?? '',
      lost: null
    }
    const system = await this.d.system.detect(name, { fresh: true })
    if (system.found) {
      const { path, version } = system
      return { ...base, state: 'ok', source: 'system', path, installedVersion: version }
    }
    const copy = entry && (await this.downloadedCopy(name, entry, { fresh: true }))
    if (copy) {
      const outdated = !!listed && listed.version !== copy.version
      return {
        ...base,
        state: outdated ? 'outdated' : 'ok',
        source: 'downloaded',
        path: copy.path,
        installedVersion: copy.version
      }
    }
    const unsupported = !!listed && !this.artifactFor(listed)
    return {
      ...base,
      state: unsupported ? 'unsupported' : 'missing',
      source: null,
      path: null,
      installedVersion: null
    }
  }

  /** Fills `lost` for required tools that worked before and have no usable copy now. */
  private async describeLosses(tools: SidecarToolStatus[]): Promise<void> {
    const lastUsed = await this.d.lastUsed.read()
    const installed = await this.d.registry.read()
    for (const tool of tools) {
      if (!tool.required || tool.source) continue
      const entry = installed[tool.name]
      // A download from before `last-used.json` existed also counts as used.
      const previous: LastUsedEntry | undefined =
        lastUsed[tool.name] ??
        (entry && { source: 'downloaded', path: this.binaryPath(entry) ?? '' })
      if (previous) tool.lost = await this.lossOf(tool.name, previous)
    }
  }

  private async lossOf(name: string, previous: LastUsedEntry): Promise<SidecarLoss> {
    const loss: SidecarLoss = {
      ...previous,
      reason: 'not-found',
      foundVersion: null,
      minimumVersion: null
    }
    if (!(await isFile(previous.path))) return loss
    if (previous.source === 'downloaded') return { ...loss, reason: 'not-running' }
    const verdict = await this.d.system.assess(name, previous.path)
    // Still fine where it was, but the search no longer reaches it.
    if (verdict.found) return loss
    const tooOld = verdict.reason === 'too-old'
    return {
      ...loss,
      reason: verdict.reason,
      foundVersion: tooOld ? verdict.version : null,
      minimumVersion: tooOld ? verdict.minimumVersion : null
    }
  }

  /** What `install` would download for these tools; empty when they are all current. */
  async plan(requested: string[]): Promise<SidecarDownloadPlan> {
    const { data: manifest } = await this.loadManifest()
    return this.describe(await this.pendingUnits(manifest, requested))
  }

  /**
   * Instala ferramentas pedidas. Passa SEMPRE pelo ConsentGate: no desktop o aceite foi dado na
   * própria UI (`sidecars:plan`); no servidor o gate recusa.
   */
  async install(requested: string[]): Promise<SidecarInstallResult> {
    if (this.active) throw new AppError('SIDECAR_BUSY', 'Já existe uma instalação em andamento')
    const ctrl = new AbortController()
    this.active = ctrl
    try {
      const { data: manifest } = await this.loadManifest()
      const units = await this.pendingUnits(manifest, requested)
      if (units.length === 0) return { outcome: 'installed', tools: [] }

      const accepted = await this.d.consent.confirmDownload(this.describe(units))
      if (!accepted) return { outcome: 'declined' }

      // Cada unidade é independente: a falha de uma não impede as demais.
      const installed: string[] = []
      const failures: SidecarInstallFailure[] = []
      let firstError: unknown
      try {
        for (const unit of units) {
          const names = unit.tools.map((t) => t.name)
          try {
            await this.d.installer.installUnit(unit, ctrl.signal, this.d.emitProgress)
            installed.push(...names)
          } catch (err) {
            if (err instanceof AppError && err.code === 'CANCELLED') throw err
            this.d.log.error(`sidecar install falhou: ${names.join('+')}`, err)
            firstError ??= err
            failures.push({
              tools: names,
              code: err instanceof AppError ? err.code : 'UNKNOWN',
              message: err instanceof Error ? err.message : String(err)
            })
          }
        }
      } finally {
        await this.collectGarbage()
      }
      if (installed.length === 0 && failures.length > 0) throw firstError
      return failures.length > 0
        ? { outcome: 'installed', tools: installed, failures }
        : { outcome: 'installed', tools: installed }
    } catch (err) {
      if (err instanceof AppError && err.code === 'CANCELLED') return { outcome: 'cancelled' }
      throw err
    } finally {
      this.active = null
    }
  }

  /** Best-effort (boot e fim de instalação): sobras `.partial-*` travadas ficam para a próxima vez. */
  async collectGarbage(): Promise<void> {
    try {
      await this.d.installer.collectGarbage()
    } catch (err) {
      this.d.log.warn('sidecar gc falhou', err)
    }
  }

  cancel(): boolean {
    if (!this.active) return false
    this.active.abort()
    return true
  }

  /** Para o ShutdownCoordinator. */
  dispose(): void {
    this.active?.abort()
  }

  private loadManifest(): Promise<{ data: SidecarManifest; offline: boolean }> {
    return this.d.manifests.load('sidecar', remote.sidecarManifestUrl, sidecarManifestSchema)
  }

  private artifactFor(tool: SidecarToolManifest): SidecarArtifact | undefined {
    return tool.artifacts[this.d.platform]?.[this.d.arch]
  }

  /**
   * Agrupa ferramentas que compartilham o mesmo artefato (mesmo sha256) em uma única unidade. As
   * irmãs entram mesmo sem terem sido pedidas (ex.: já vêm do sistema): o diretório do artefato é
   * um só, e uma cópia podada sem elas quebraria quem o usasse depois.
   */
  /** Archives to fetch for the requested tools that are not current yet. */
  private async pendingUnits(
    manifest: SidecarManifest,
    requested: string[]
  ): Promise<InstallUnit[]> {
    const statuses = await this.inspectTools(manifest)
    const pending = [...new Set(requested)].filter((name) => {
      const status = statuses.find((t) => t.name === name)
      if (!status || !manifest.tools.some((t) => t.name === name))
        throw new AppError('UNKNOWN_TOOL', `Ferramenta desconhecida: ${name}`)
      if (status.state === 'unsupported') {
        throw new AppError(
          'UNSUPPORTED_PLATFORM',
          `${name} não tem build para ${this.d.platform}/${this.d.arch}`
        )
      }
      return status.state !== 'ok'
    })
    return pending.length === 0 ? [] : this.planUnits(manifest, pending)
  }

  private describe(units: InstallUnit[]): SidecarDownloadPlan {
    return {
      installDir: this.d.dirs.root,
      items: units.map((u) => ({
        tools: u.tools.map((t) => ({ name: t.name, version: t.version })),
        host: new URL(u.url).host
      }))
    }
  }

  private planUnits(manifest: SidecarManifest, names: string[]): InstallUnit[] {
    const bySha = new Map<string, InstallUnit>()
    for (const name of names) {
      const art = this.artifactFor(manifest.tools.find((t) => t.name === name)!)!
      const key = art.sha256.toLowerCase()
      if (bySha.has(key)) continue
      bySha.set(key, {
        url: art.url,
        sha256: key,
        archiveType: art.archiveType,
        tools: manifest.tools.flatMap((tool) => {
          const sibling = this.artifactFor(tool)
          return sibling?.sha256.toLowerCase() === key
            ? [
                {
                  name: tool.name,
                  version: tool.version,
                  binaryRelativePath: sibling.binaryRelativePath
                }
              ]
            : []
        })
      })
    }
    return [...bySha.values()]
  }

  /** The downloaded binary, only if the file is there and runs. */
  private async downloadedCopy(
    name: string,
    entry: InstalledEntry,
    opts: InspectOptions = {}
  ): Promise<Omit<ResolvedSidecar, 'name' | 'source'> | null> {
    const path = this.binaryPath(entry)
    if (!path) return null
    const env = buildRuntimeEnv(entry.archiveType, this.d.installer.archiveDir(entry.archiveSha256))
    const probe = await this.d.inspector.inspect(name, path, env, opts)
    return probe.ran ? { version: entry.version, path, env } : null
  }

  private binaryPath(entry: InstalledEntry): string | null {
    try {
      return resolveInside(
        this.d.installer.archiveDir(entry.archiveSha256),
        entry.binaryRelativePath
      )
    } catch {
      return null
    }
  }
}
