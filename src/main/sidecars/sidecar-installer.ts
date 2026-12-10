import { randomUUID } from 'node:crypto'
import { chmod, mkdir, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { AppError } from '../errors'
import { buildRuntimeEnv, resolveInside } from './binary-path'
import { probeArgs } from './tool-catalog'
import { downloadVerified } from './downloader'
import {
  bestEffortRm,
  defaultRenameDelays,
  describeError,
  realFs,
  renameWithRetry,
  sleep,
  type FsOps
} from './fs-resilient'
import { copyPruned } from './prune'
import type { Extractor } from './extractors/extractor'
import type { InstalledRegistry } from './installed-registry'
import type { ProcessRunner } from './process-runner'
import type { ArchiveType, InstallUnit, Log, SidecarDirs } from './types'
import type { SidecarProgress } from '../../shared/ipc-contract'

export type ProgressSink = (p: SidecarProgress) => void

const EXT: Record<ArchiveType, string> = { zip: 'zip', '7z': '7z', appimage: 'AppImage' }

export class SidecarInstaller {
  constructor(
    private readonly d: {
      dirs: SidecarDirs
      runner: ProcessRunner
      extractors: Record<ArchiveType, Extractor>
      registry: InstalledRegistry
      idleTimeoutMs: number
      log: Log
      /** Test seams. */
      fs?: FsOps
      sleep?: (ms: number) => Promise<void>
      renameDelaysMs?: number[]
    }
  ) {}

  private get fs(): FsOps {
    return this.d.fs ?? realFs
  }

  archiveDir(sha256: string): string {
    return join(this.d.dirs.archives, sha256.toLowerCase())
  }

  async installUnit(unit: InstallUnit, signal: AbortSignal, emit: ProgressSink): Promise<void> {
    const label = unit.tools.map((t) => t.name).join('+')
    const { dirs } = this.d
    const final = this.archiveDir(unit.sha256)
    const progress = (
      phase: SidecarProgress['phase'],
      received = 0,
      total: number | null = null
    ): void => emit({ archive: label, phase, received, total })

    const reused =
      (await this.hasAllBinaries(final, unit)) && (await this.stillRuns(final, unit, signal))
    if (!reused) {
      await mkdir(dirs.archives, { recursive: true })
      await mkdir(dirs.downloads, { recursive: true })
      const file = join(dirs.downloads, `${unit.sha256}.${EXT[unit.archiveType]}`)
      const staging = join(dirs.archives, `.partial-${unit.sha256}-${randomUUID()}`)
      const prunedDir = `${staging}-pruned`
      try {
        progress('downloading')
        await downloadVerified({
          url: unit.url,
          sha256: unit.sha256,
          destFile: file,
          signal,
          idleTimeoutMs: this.d.idleTimeoutMs,
          log: this.d.log,
          onProgress: (r, t) => progress('downloading', r, t)
        })
        progress('extracting')
        await mkdir(staging)
        const fullRoot = await this.d.extractors[unit.archiveType].extract(file, staging, signal)
        const pruned = await this.tryPrune(fullRoot, prunedDir, unit, signal)
        await this.adopt(pruned, fullRoot, final)
      } finally {
        await bestEffortRm(this.fs, staging, this.d.log)
        await bestEffortRm(this.fs, prunedDir, this.d.log)
        await bestEffortRm(this.fs, file, this.d.log)
      }
    }

    if (!reused) {
      progress('probing')
      try {
        await this.probeAll(final, unit, signal)
      } catch (err) {
        await bestEffortRm(this.fs, final, this.d.log)
        throw err
      }
    }

    const installedAt = new Date().toISOString()
    await this.d.registry.update((tools) => {
      for (const t of unit.tools) {
        tools[t.name] = {
          version: t.version,
          archiveSha256: unit.sha256.toLowerCase(),
          archiveType: unit.archiveType,
          binaryRelativePath: t.binaryRelativePath,
          installedAt
        }
      }
    })
    progress('done')
  }

  /**
   * Removes unreferenced artifact directories and leftover staging dirs (`.partial-*`).
   * Best-effort: locked files (EBUSY) are left for the next boot.
   */
  async collectGarbage(): Promise<void> {
    const referenced = new Set(
      Object.values(await this.d.registry.read()).map((e) => e.archiveSha256)
    )
    const entries = await readdir(this.d.dirs.archives).catch(() => [] as string[])
    for (const name of entries) {
      if (referenced.has(name)) continue
      this.d.log.info(`sidecar gc: removendo ${name}`)
      await bestEffortRm(this.fs, join(this.d.dirs.archives, name), this.d.log)
    }
    // Keep partial downloads (.part) for 7 days to allow resume.
    const maxAgeMs = 7 * 24 * 3600 * 1000
    for (const name of await readdir(this.d.dirs.downloads).catch(() => [] as string[])) {
      const full = join(this.d.dirs.downloads, name)
      const st = await stat(full).catch(() => null)
      if (st && Date.now() - st.mtimeMs > maxAgeMs) await bestEffortRm(this.fs, full, this.d.log)
    }
  }

  /**
   * Fallback ladder to publish into `final` (handles transient Windows file locks):
   * rename with backoff -> copy pruned tree -> repeat with the full tree (never executed).
   */
  private async adopt(pruned: string | null, fullRoot: string, final: string): Promise<void> {
    const candidates = pruned ? [pruned, fullRoot] : [fullRoot]
    const wait = this.d.sleep ?? sleep
    const delays = this.d.renameDelaysMs ?? defaultRenameDelays()
    let first: unknown
    for (const src of candidates) {
      const kind = src === fullRoot ? 'árvore completa' : 'árvore podada'
      await bestEffortRm(this.fs, final, this.d.log)
      try {
        await renameWithRetry(this.fs, src, final, delays, wait, this.d.log)
        return
      } catch (err) {
        first ??= err
        this.d.log.warn(
          `sidecar install: rename (${kind}) falhou -> ${final}; copiando`,
          describeError(err)
        )
      }
      try {
        await bestEffortRm(this.fs, final, this.d.log)
        await this.fs.cp(src, final)
        // Source may still be locked; finally/GC will clean it up.
        await bestEffortRm(this.fs, src, this.d.log)
        return
      } catch (err) {
        first ??= err
        this.d.log.warn(`sidecar install: cópia (${kind}) falhou -> ${final}`, describeError(err))
        await bestEffortRm(this.fs, final, this.d.log)
      }
    }
    throw new AppError(
      'EXTRACT_FAILED',
      `Não foi possível instalar em ${final}: ${describeError(first)}`,
      { cause: first }
    )
  }

  /** Ensures execute permissions and probes each tool under `root`. */
  private async probeAll(root: string, unit: InstallUnit, signal: AbortSignal): Promise<void> {
    for (const tool of unit.tools) {
      const bin = resolveInside(root, tool.binaryRelativePath)
      if (process.platform !== 'win32') await chmod(bin, 0o755)
      const res = await this.d.runner.run(bin, probeArgs(tool.name), {
        signal,
        timeoutMs: 15_000,
        env: buildRuntimeEnv(unit.archiveType, root)
      })
      if (res.code !== 0) {
        throw new AppError(
          'PROBE_FAILED',
          `${tool.name} não executou (código ${res.code}): ${res.stderr.slice(0, 300)}`
        )
      }
    }
  }

  /**
   * Builds and probes a pruned copy (binaries + dependencies). Any failure falls back
   * to the full tree — pruning is an optimization and must never block installation.
   */
  private async tryPrune(
    fullRoot: string,
    prunedDir: string,
    unit: InstallUnit,
    signal: AbortSignal
  ): Promise<string | null> {
    try {
      const stats = await copyPruned(fullRoot, prunedDir, unit.archiveType, unit.tools)
      await this.probeAll(prunedDir, unit, signal)
      this.d.log.info(
        `sidecar prune: ${unit.tools.map((t) => t.name).join('+')} -> ${stats.files} arquivos, ${(stats.bytes / 1e6).toFixed(1)} MB`
      )
      return prunedDir
    } catch (err) {
      if (err instanceof AppError && err.code === 'CANCELLED') throw err
      this.d.log.warn('sidecar prune falhou; mantendo árvore completa', err)
      await bestEffortRm(this.fs, prunedDir, this.d.log)
      return null
    }
  }

  /** An extracted copy that stopped running is thrown away, so it gets downloaded again. */
  private async stillRuns(root: string, unit: InstallUnit, signal: AbortSignal): Promise<boolean> {
    try {
      await this.probeAll(root, unit, signal)
      return true
    } catch (err) {
      if (err instanceof AppError && err.code === 'CANCELLED') throw err
      this.d.log.warn(`sidecar install: cópia em ${root} não roda; baixando de novo`, err)
      await bestEffortRm(this.fs, root, this.d.log)
      return false
    }
  }

  private async hasAllBinaries(root: string, unit: InstallUnit): Promise<boolean> {
    try {
      for (const t of unit.tools) {
        if (!(await stat(resolveInside(root, t.binaryRelativePath))).isFile()) return false
      }
      return true
    } catch {
      return false
    }
  }
}
