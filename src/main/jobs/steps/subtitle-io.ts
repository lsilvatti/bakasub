import { readFile, writeFile } from 'node:fs/promises'
import { basename, extname } from 'node:path'
import type { SubtitleTextFormat } from '../../../shared/ipc-contract'
import { AppError } from '../../errors'
import {
  assFormat,
  decodeSubtitle,
  srtFormat,
  vttFormat,
  SubtitleParseError,
  type SubtitleDocument,
  type SubtitleFormat
} from '../../parsers'

export type TextFormatId = SubtitleTextFormat

const FORMATS: Readonly<Record<TextFormatId, SubtitleFormat<unknown>>> = {
  srt: srtFormat as SubtitleFormat<unknown>,
  // The actual ASS/SSA dialect comes from the file content; both share the same format object.
  ass: assFormat as SubtitleFormat<unknown>,
  ssa: assFormat as SubtitleFormat<unknown>,
  vtt: vttFormat as SubtitleFormat<unknown>
}

export function formatFor(id: TextFormatId): SubtitleFormat<unknown> {
  return FORMATS[id]
}

export function formatFromPath(path: string): TextFormatId {
  const ext = extname(path).slice(1).toLowerCase()
  if (Object.hasOwn(FORMATS, ext)) return ext as TextFormatId
  throw new AppError('INVALID_SUBTITLE', `Unsupported subtitle extension: ${basename(path)}`)
}

/** Reads, decodes, and parses a subtitle file. Unparseable files throw `INVALID_SUBTITLE` (filename only, no full path). */
export async function readSubtitle(
  path: string,
  id: TextFormatId = formatFromPath(path)
): Promise<{ doc: SubtitleDocument<unknown>; format: SubtitleFormat<unknown> }> {
  const format = formatFor(id)
  const { text, meta } = decodeSubtitle(await readFile(path))
  try {
    return { doc: format.parse(text, meta), format }
  } catch (err) {
    if (err instanceof SubtitleParseError)
      throw new AppError('INVALID_SUBTITLE', `${basename(path)}: ${err.code}`)
    throw err
  }
}

/** Serializes with `auto` repairs and writes UTF-8 (preserving BOM if present in the source). */
export async function writeSubtitle(
  path: string,
  doc: SubtitleDocument<unknown>,
  format: SubtitleFormat<unknown>
): Promise<string[]> {
  const { text, applied } = format.serializeRepaired(doc)
  await writeFile(path, (doc.meta.bom ? '﻿' : '') + text, 'utf8')
  return applied.map((a) => a.code)
}
