import { readdir, realpath, stat } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative } from 'node:path'
import { AppError } from '../errors'
import { MAX_SUBTITLE_BYTES, SUBTITLE_EXTENSIONS, validateInputFile } from '../media/path-guard'

export interface ScannedFile {
  /** Resolved real path (symlinks followed). */
  readonly path: string
  readonly size: number
  /** Path relative to the batch root folder, or basename for standalone files. */
  readonly relPath: string
  /** Relative directory used for folder mirroring ('' at root). */
  readonly relDir: string
}

export interface ScanOptions {
  readonly recursive: boolean
  readonly extensions: readonly string[]
  /** Defaults to 2000. */
  readonly maxFiles?: number
  /** Defaults to 10. */
  readonly maxDepth?: number
}

const natural = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })

function limitFor(path: string): number | undefined {
  return SUBTITLE_EXTENSIONS.some((e) => path.toLowerCase().endsWith(e))
    ? MAX_SUBTITLE_BYTES
    : undefined
}

/**
 * Enumerates a folder selected in the Main dialog. Skips hidden entries and does not follow
 * directory symlinks (prevents cycles); each file passes through the standard job validator.
 * Uses natural sort (`ep2` before `ep10`), listing a directory's files before its subfolders.
 */
export async function scanFolder(
  root: string,
  opts: ScanOptions
): Promise<{ root: string; files: ScannedFile[]; truncated: boolean }> {
  if (!isAbsolute(root)) throw new AppError('INVALID_PATH', 'relative')
  let realRoot: string
  try {
    realRoot = await realpath(root)
  } catch {
    throw new AppError('INVALID_PATH', 'not-found')
  }
  if (!(await stat(realRoot)).isDirectory()) throw new AppError('INVALID_PATH', 'not-a-directory')

  const maxFiles = opts.maxFiles ?? 2000
  const maxDepth = opts.maxDepth ?? 10
  const files: ScannedFile[] = []
  let truncated = false

  const walk = async (dir: string, depth: number): Promise<void> => {
    const entries = (await readdir(dir, { withFileTypes: true }))
      .filter((e) => !e.name.startsWith('.'))
      .sort((a, b) => natural.compare(a.name, b.name))
    for (const e of entries.filter((x) => !x.isDirectory())) {
      if (!opts.extensions.includes(extname(e.name).toLowerCase())) continue
      if (e.isSymbolicLink() && !(await stat(join(dir, e.name)).catch(() => null))?.isFile())
        continue
      if (files.length >= maxFiles) {
        truncated = true
        return
      }
      const f = await validateInputFile(join(dir, e.name), opts.extensions, limitFor(e.name)).catch(
        () => null
      )
      if (!f) continue
      const relPath = relative(realRoot, join(dir, e.name))
      files.push({ path: f.path, size: f.size, relPath, relDir: relative(realRoot, dir) })
    }
    if (!opts.recursive || depth >= maxDepth) return
    for (const e of entries.filter((x) => x.isDirectory())) {
      if (truncated) return
      await walk(join(dir, e.name), depth + 1)
    }
  }
  await walk(realRoot, 1)
  return { root: realRoot, files, truncated }
}

/** Validates standalone file selections (multi-file dialog or drag & drop) one by one. */
export async function collectFiles(
  paths: readonly string[],
  extensions: readonly string[]
): Promise<{ files: ScannedFile[]; rejected: { path: string; reason: string }[] }> {
  const files: ScannedFile[] = []
  const rejected: { path: string; reason: string }[] = []
  for (const p of paths) {
    try {
      const f = await validateInputFile(p, extensions, limitFor(p))
      files.push({ path: f.path, size: f.size, relPath: basename(f.path), relDir: '' })
    } catch (err) {
      rejected.push({ path: p, reason: err instanceof AppError ? err.message : 'invalid' })
    }
  }
  return { files, rejected }
}
