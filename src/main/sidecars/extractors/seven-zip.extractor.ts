import { access, chmod, copyFile, mkdir, stat } from 'node:fs/promises'
import { constants } from 'node:fs'
import { basename, join } from 'node:path'
import { AppError } from '../../errors'
import type { ProcessRunner } from '../process-runner'
import type { Extractor } from './extractor'

/** Extracts zip/7z archives via bundled `7za` (`7zip-bin`) without relying on OS tools. */
export class SevenZipExtractor implements Extractor {
  private resolved: Promise<string> | null = null

  /**
   * @param bundledPath Bundled `7za` binary (may live on a read-only mount such as an AppImage)
   * @param toolsDir Writable directory (`userData/bin/tools`) for an executable copy if needed
   */
  constructor(
    private readonly runner: ProcessRunner,
    private readonly bundledPath: string,
    private readonly toolsDir: string
  ) {}

  async extract(archive: string, stagingDir: string, signal?: AbortSignal): Promise<string> {
    const sevenZip = await (this.resolved ??= this.ensureExecutable().catch((err) => {
      this.resolved = null
      throw err
    }))
    const res = await this.runner.run(
      sevenZip,
      ['x', '-y', '-bd', '-aoa', `-o${stagingDir}`, archive],
      { signal, timeoutMs: 10 * 60_000 }
    )
    if (res.code !== 0) {
      throw new AppError(
        'EXTRACT_FAILED',
        `7za saiu com código ${res.code}: ${res.stderr.slice(0, 500)}`
      )
    }
    return stagingDir
  }

  /**
   * npm does not preserve the executable bit on `7za`, and in an AppImage the binary lives
   * on a read-only squashfs mount (`chmod` fails with EROFS). Falls back to a writable copy.
   */
  private async ensureExecutable(): Promise<string> {
    if (process.platform === 'win32') return this.bundledPath
    // access(X_OK) is unreliable on FUSE/squashfs (AppImage): it may report OK while spawn
    // fails with EACCES. Check the mode execute bits directly as the source of truth.
    const bundled = await stat(this.bundledPath)
    if ((bundled.mode & 0o111) !== 0) {
      try {
        await access(this.bundledPath, constants.X_OK)
        return this.bundledPath
      } catch {
        /* fall through to writable copy */
      }
    }
    const target = join(this.toolsDir, basename(this.bundledPath))
    const [src, dst] = [bundled, await stat(target).catch(() => null)]
    if (!dst || dst.size !== src.size) {
      await mkdir(this.toolsDir, { recursive: true })
      await copyFile(this.bundledPath, target)
    }
    await chmod(target, 0o755)
    return target
  }
}
