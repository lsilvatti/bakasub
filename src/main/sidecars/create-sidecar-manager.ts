import { join } from 'node:path'
import { remote } from '../config/remote'
import { AppImageExtractor } from './extractors/appimage.extractor'
import { SevenZipExtractor } from './extractors/seven-zip.extractor'
import { InstalledRegistry } from './installed-registry'
import { LastUsedStore } from './last-used-store'
import { ManifestClient } from './manifest-client'
import { ProcessRunner } from './process-runner'
import { SidecarInstaller } from './sidecar-installer'
import { SidecarManager } from './sidecar-manager'
import { SystemSidecarManager } from './system-sidecar-manager'
import { SystemToolDetector } from './system-tools'
import { ToolInspector } from './tool-inspector'
import type { ConsentGate, Log, SidecarDirs, SidecarMode, VideoToolManager } from './types'
import type { SidecarProgress } from '../../shared/ipc-contract'

export interface SidecarModuleOptions {
  binDir: string
  cacheDir: string
  sevenZipPath: string
  consent: ConsentGate
  emitProgress(p: SidecarProgress): void
  emitChanged?(): void
  log: Log
  platform?: string
  arch?: string
  /** Ambiente em que as ferramentas do sistema são procuradas (`PATH`) e lido `BAKASUB_SIDECARS`. */
  env?: NodeJS.ProcessEnv
}

/** `BAKASUB_SIDECARS`: ausente ou vazio é `managed`; um valor desconhecido impede o boot. */
export function sidecarMode(env: NodeJS.ProcessEnv): SidecarMode {
  const value = env['BAKASUB_SIDECARS']?.trim() ?? ''
  if (value === '' || value === 'managed') return 'managed'
  if (value === 'system') return 'system'
  throw new Error(`BAKASUB_SIDECARS inválido: "${value}". Use "managed" ou "system".`)
}

/** Composition root do módulo de sidecars — livre de `electron`, portanto testável em Node puro. */
export function createSidecarModule(o: SidecarModuleOptions): {
  manager: VideoToolManager
  runner: ProcessRunner
  mode: SidecarMode
} {
  const env = o.env ?? process.env
  const mode = sidecarMode(env)
  const platform = o.platform ?? process.platform
  const runner = new ProcessRunner(o.log)
  const inspector = new ToolInspector(runner, o.log)
  const system = new SystemToolDetector({ platform, env, inspector, log: o.log })

  if (mode === 'system') {
    o.log.info('ferramentas de vídeo: modo system (só as instaladas no sistema, sem download)')
    const manager = new SystemSidecarManager({ system, emitChanged: o.emitChanged, log: o.log })
    return { manager, runner, mode }
  }

  const dirs: SidecarDirs = {
    root: o.binDir,
    archives: join(o.binDir, 'archives'),
    downloads: join(o.binDir, 'downloads'),
    registryFile: join(o.binDir, 'installed.json')
  }
  const registry = new InstalledRegistry(dirs.registryFile, o.log)
  const sevenZip = new SevenZipExtractor(runner, o.sevenZipPath, join(o.binDir, 'tools'))
  const installer = new SidecarInstaller({
    dirs,
    runner,
    registry,
    idleTimeoutMs: remote.downloadIdleTimeoutMs,
    log: o.log,
    extractors: {
      zip: sevenZip,
      '7z': sevenZip,
      appimage: new AppImageExtractor(runner)
    }
  })
  const manifests = new ManifestClient({
    cacheDir: o.cacheDir,
    timeoutMs: remote.manifestTimeoutMs,
    log: o.log
  })
  const manager = new SidecarManager({
    manifests,
    registry,
    installer,
    system,
    inspector,
    lastUsed: new LastUsedStore(join(o.binDir, 'last-used.json'), o.log),
    consent: o.consent,
    dirs,
    platform,
    arch: o.arch ?? process.arch,
    emitProgress: o.emitProgress,
    emitChanged: o.emitChanged,
    log: o.log
  })
  return { manager, runner, mode }
}
