import { join, resolve, sep } from 'node:path'
import { AppError } from '../errors'
import type { ArchiveType } from './types'

/** Resolves a manifest `binaryRelativePath` inside `root`, rejecting path traversal. */
export function resolveInside(root: string, relativePath: string): string {
  const target = resolve(root, relativePath.replace(/^[/\\]+/, ''))
  if (target !== root && !target.startsWith(root + sep)) {
    throw new AppError(
      'INVALID_MANIFEST',
      `binaryRelativePath escapa do diretório: ${relativePath}`
    )
  }
  return target
}

/** Extracted AppImages depend on shared libraries bundled under `usr/lib`. */
export function buildRuntimeEnv(archiveType: ArchiveType, root: string): Record<string, string> {
  if (archiveType !== 'appimage' || process.platform !== 'linux') return {}
  const libs = [join(root, 'usr', 'lib'), process.env['LD_LIBRARY_PATH']].filter(Boolean)
  return { LD_LIBRARY_PATH: libs.join(':') }
}
