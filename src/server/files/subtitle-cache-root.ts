import { realpath, stat } from 'node:fs/promises'
import { dirname, extname, isAbsolute } from 'node:path'
import { SUBTITLE_EXTENSIONS } from '../../shared/file-types'

/**
 * The folder where `subtitles:download` saves OpenSubtitles files (`<cache>/opensubtitles`, under
 * `/data`, outside every media volume). It is accepted only as a subtitle *input* (see
 * `path-policy.ts`): never as a video source, an output folder or a write target.
 *
 * The folder is created on the first download, so it is resolved on each check, not at boot.
 */
export class SubtitleCacheRoot {
  constructor(private readonly dir: string) {}

  /**
   * The real path of `path` when it is a regular subtitle file directly inside the cache folder;
   * `null` otherwise. `realpath` runs first, so `..` segments and symlinks leaving the folder (or
   * pointing to a non-subtitle file in it) are refused, and a missing file is just `null`: the
   * caller keeps its own error, so this is no existence oracle.
   */
  async resolve(path: string): Promise<string | null> {
    if (!isAbsolute(path)) return null
    const [root, real] = await Promise.all([
      realpath(this.dir).catch(() => null),
      realpath(path).catch(() => null)
    ])
    if (root === null || real === null || dirname(real) !== root) return null
    if (!(SUBTITLE_EXTENSIONS as readonly string[]).includes(extname(real).toLowerCase()))
      return null
    const info = await stat(real).catch(() => null)
    return info?.isFile() ? real : null
  }
}
