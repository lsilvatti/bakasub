import { constants, type Dirent } from 'node:fs'
import { access, readdir, realpath, stat } from 'node:fs/promises'
import { dirname, extname, isAbsolute, join, sep } from 'node:path'
import { AppError } from '../../main/errors'
import { MEDIA_EXTENSIONS, SUBTITLE_EXTENSIONS } from '../../shared/file-types'
import { nameMatches } from '../../shared/name-match'
import type { VolumeEntry, VolumeListing, VolumeShow } from '../../shared/web-api'

/** A folder with more entries than this is listed partially (`truncated`). */
export const MAX_ENTRIES = 2_000

const SHOWN: Readonly<Record<VolumeShow, readonly string[]>> = {
  media: MEDIA_EXTENSIONS,
  subtitle: SUBTITLE_EXTENSIONS,
  any: [...MEDIA_EXTENSIONS, ...SUBTITLE_EXTENSIONS],
  none: []
}

const outside = (): AppError => new AppError('INVALID_PATH', 'outside-roots')
const collator = new Intl.Collator('en', { numeric: true, sensitivity: 'base' })

/**
 * The folders the web UI may browse and pick from (the volumes mounted into the container, e.g. `/media` and
 * `/anime`). Every path is resolved with `realpath` before the check, so `..` segments and
 * symlinks that point outside the roots are refused, not followed.
 */
export class VolumeRoots {
  private constructor(readonly roots: readonly string[]) {}

  /** Resolves each configured root; missing ones are left out and reported. */
  static async open(dirs: readonly string[]): Promise<{ roots: VolumeRoots; missing: string[] }> {
    const roots: string[] = []
    const missing: string[] = []
    for (const dir of dirs) {
      const real = await realpath(dir).catch(() => null)
      if (real && (await stat(real)).isDirectory()) {
        if (!roots.includes(real)) roots.push(real)
      } else missing.push(dir)
    }
    return { roots: new VolumeRoots(roots), missing }
  }

  rootOf(real: string): string | null {
    return (
      this.roots.find((r) => real === r || real.startsWith(r.endsWith(sep) ? r : r + sep)) ?? null
    )
  }

  /** The real path of `path` when it lies inside a root; `INVALID_PATH` otherwise. */
  async resolve(path: string): Promise<string> {
    if (!isAbsolute(path)) throw new AppError('INVALID_PATH', 'relative')
    const real = await realpath(path).catch(() => null)
    if (real !== null) {
      if (!this.rootOf(real)) throw outside()
      return real
    }
    // Walk up to the nearest existing ancestor so paths outside the roots still report
    // `outside-roots` instead of acting as a filesystem existence oracle.
    let cur = dirname(path)
    for (;;) {
      const ancestor = await realpath(cur).catch(() => null)
      if (ancestor !== null) {
        if (!this.rootOf(ancestor)) throw outside()
        throw new AppError('INVALID_PATH', 'not-found')
      }
      const next = dirname(cur)
      if (next === cur) throw outside()
      cur = next
    }
  }

  /**
   * One folder (or the roots when `path` is `null`): folders first, then the shown files.
   * `query` keeps only the names that contain it, applied before the `MAX_ENTRIES` cap so a
   * folder too large to list whole can still be searched.
   */
  async list(path: string | null, show: VolumeShow, query?: string): Promise<VolumeListing> {
    const wanted = query?.trim() ? (name: string) => nameMatches(name, query) : () => true
    if (path === null) {
      return {
        path: null,
        parent: null,
        root: null,
        entries: this.roots
          .filter(wanted)
          .map((r) => ({ name: r, path: r, kind: 'folder' as const })),
        truncated: false,
        writable: false
      }
    }
    const dir = await this.resolve(path)
    if (!(await stat(dir)).isDirectory()) throw new AppError('INVALID_PATH', 'not-a-directory')
    const root = this.rootOf(dir)!
    let dirents: Dirent[]
    try {
      dirents = await readdir(dir, { withFileTypes: true })
    } catch {
      throw new AppError('INVALID_PATH', 'unreadable')
    }
    const allowed = SHOWN[show]
    const entries: VolumeEntry[] = []
    let truncated = false
    for (const d of dirents) {
      if (d.name.startsWith('.') || !wanted(d.name)) continue
      if (entries.length >= MAX_ENTRIES) {
        truncated = true
        break
      }
      const entry = await this.entry(join(dir, d.name), d.name, allowed)
      if (entry) entries.push(entry)
    }
    entries.sort((a, b) =>
      a.kind === b.kind ? collator.compare(a.name, b.name) : a.kind === 'folder' ? -1 : 1
    )
    return {
      path: dir,
      parent: dir === root ? null : dirname(dir),
      root,
      entries,
      truncated,
      writable: await access(dir, constants.W_OK).then(
        () => true,
        () => false
      )
    }
  }

  /** `null` for what is not shown: other extensions, broken links, links leaving the roots. */
  private async entry(
    full: string,
    name: string,
    allowed: readonly string[]
  ): Promise<VolumeEntry | null> {
    const real = await realpath(full).catch(() => null)
    if (!real || !this.rootOf(real)) return null
    const st = await stat(real).catch(() => null)
    if (!st) return null
    if (st.isDirectory()) return { name, path: full, kind: 'folder' }
    if (!st.isFile() || !allowed.includes(extname(name).toLowerCase())) return null
    return { name, path: full, kind: 'file', size: st.size }
  }
}
