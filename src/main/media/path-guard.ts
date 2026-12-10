import { constants } from 'node:fs'
import { access, realpath, stat, statfs } from 'node:fs/promises'
import { extname, isAbsolute } from 'node:path'
import { AppError } from '../errors'
import { logger } from '../logging/logger'

import { MEDIA_EXTENSIONS, SUBTITLE_EXTENSIONS } from '../../shared/file-types'

export { MEDIA_EXTENSIONS, SUBTITLE_EXTENSIONS }
/** Anything larger than this is not a valid subtitle file. */
export const MAX_SUBTITLE_BYTES = 50 * 1024 * 1024

type InvalidReason =
  | 'relative'
  | 'not-found'
  | 'not-a-file'
  | 'not-a-directory'
  | 'extension'
  | 'unreadable'
  | 'not-writable'
  | 'too-large'

const invalid = (reason: InvalidReason): AppError => new AppError('INVALID_PATH', reason)

/**
 * Single validator for paths coming from the renderer (file dialogs or drag & drop). Resolves
 * symlinks and enforces: absolute path, readable regular file, allowed extension (both requested
 * and resolved targets), and size limit. Error messages use stable reason codes for the UI.
 */
export async function validateInputFile(
  path: string,
  allowed: readonly string[],
  maxBytes = Number.POSITIVE_INFINITY
): Promise<{ path: string; size: number }> {
  if (!isAbsolute(path)) throw invalid('relative')
  const okExt = (p: string): boolean => allowed.includes(extname(p).toLowerCase())
  if (!okExt(path)) throw invalid('extension')
  let real: string
  try {
    real = await realpath(path)
  } catch {
    throw invalid('not-found')
  }
  const st = await stat(real)
  if (!st.isFile()) throw invalid('not-a-file')
  if (!okExt(real)) throw invalid('extension')
  if (st.size > maxBytes) throw invalid('too-large')
  try {
    await access(real, constants.R_OK)
  } catch {
    throw invalid('unreadable')
  }
  return { path: real, size: st.size }
}

export async function validateOutputDir(path: string): Promise<string> {
  if (!isAbsolute(path)) throw invalid('relative')
  let real: string
  try {
    real = await realpath(path)
  } catch {
    throw invalid('not-found')
  }
  if (!(await stat(real)).isDirectory()) throw invalid('not-a-directory')
  try {
    await access(real, constants.W_OK)
  } catch {
    throw invalid('not-writable')
  }
  return real
}

const STATFS_UNSUPPORTED = new Set(['ENOSYS', 'EOPNOTSUPP', 'EINVAL'])

/**
 * Fails fast with `DISK_FULL` instead of breaking mid-mux/extract. NAS/SMB/NFS/FUSE mounts may
 * not support `statfs` or report 0 blocks: warn and proceed (actual write failures are handled
 * by `.partial` cleanup).
 */
export async function ensureFreeSpace(dir: string, bytes: number): Promise<void> {
  let fs: Awaited<ReturnType<typeof statfs>>
  try {
    fs = await statfs(dir)
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code
    if (code && STATFS_UNSUPPORTED.has(code)) {
      logger.jobs.warn(`statfs unsupported on ${dir} (${code}); skipping free-space check`)
      return
    }
    throw err
  }
  if (Number(fs.blocks) === 0 || Number(fs.bsize) === 0) {
    logger.jobs.warn(`statfs reported no capacity for ${dir}; skipping free-space check`)
    return
  }
  const free = Number(fs.bavail) * Number(fs.bsize)
  if (free < bytes)
    throw new AppError('DISK_FULL', `Not enough disk space: need ${bytes} bytes, have ${free}`)
}
