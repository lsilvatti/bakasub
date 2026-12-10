import { readFile, writeFile } from 'node:fs/promises'
import { AppError } from '../errors'
import { buildSubtitleExtractArgs, stripDefaultFont, type Mp4Extraction } from './ffmpeg'
import type { CommandRunner, ToolResolver } from './mkvtoolnix-service'

/** Missing outputs are left for the extraction step to report. */
async function clean(path: string): Promise<void> {
  const srt = await readFile(path, 'utf8').catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return null
    throw err
  })
  if (srt !== null) await writeFile(path, stripDefaultFont(srt), 'utf8')
}

/**
 * Facade over ffmpeg, used only for MP4 subtitles. Optional sidecar: absence maps to
 * `FFMPEG_MISSING` so the UI can prompt for download. Abort terminates the process via
 * `ProcessRunner`; no timeout is set because large files take time.
 */
export class Ffmpeg {
  constructor(
    private readonly runner: CommandRunner,
    private readonly tools: ToolResolver
  ) {}

  /** Fails fast at job start, before any work begins. */
  async ensureAvailable(): Promise<void> {
    await this.resolve()
  }

  async extractSubtitles(
    source: string,
    tracks: readonly Mp4Extraction[],
    opts: { signal?: AbortSignal } = {}
  ): Promise<void> {
    const tool = await this.resolve()
    const r = await this.runner.run(tool.path, buildSubtitleExtractArgs(source, tracks), {
      env: tool.env,
      signal: opts.signal
    })
    if (r.code !== 0)
      throw new AppError(
        'MEDIA_TOOL_FAILED',
        `ffmpeg: ${r.stderr.trim().split(/\r?\n/)[0] || `exit ${r.code}`}`
      )
    for (const t of tracks) await clean(t.output)
  }

  private async resolve(): ReturnType<ToolResolver['resolve']> {
    try {
      return await this.tools.resolve('ffmpeg')
    } catch (err) {
      if (err instanceof AppError && err.code === 'SIDECAR_MISSING')
        throw new AppError('FFMPEG_MISSING', err.message)
      throw err
    }
  }
}
