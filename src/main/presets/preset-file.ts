import { z } from 'zod'
import type { Preset, PresetInput } from '../../shared/ipc-contract'
import { MAX_PRESET_FILE_BYTES } from '../../shared/web-api'
import { AppError } from '../errors'
import { PresetInputSchema, type PresetData } from './preset.schema'

export const PRESET_FILE_FORMAT = 'bakasub-presets'
export const PRESET_FILE_VERSION = 1
export { MAX_PRESET_FILE_BYTES }
export const MAX_PRESETS_PER_FILE = 500

/**
 * Portable preset exchange format. Omits IDs, `builtin`, `copiedFrom`, and timestamps because
 * imported presets are always created as new custom presets. `version` supports future migrations.
 */
export interface PresetFile {
  format: typeof PRESET_FILE_FORMAT
  version: typeof PRESET_FILE_VERSION
  exportedAt: string
  presets: PresetInput[]
}

export function buildPresetFile(presets: readonly Preset[], now = new Date()): PresetFile {
  return {
    format: PRESET_FILE_FORMAT,
    version: PRESET_FILE_VERSION,
    exportedAt: now.toISOString(),
    presets: presets.map((p) => ({
      name: p.name,
      mediaType: p.mediaType,
      temperature: p.temperature,
      prompt: p.prompt,
      glossary: [...p.glossary]
    }))
  }
}

const Envelope = z.object({
  format: z.literal(PRESET_FILE_FORMAT),
  version: z.literal(PRESET_FILE_VERSION),
  presets: z.array(z.unknown()).max(MAX_PRESETS_PER_FILE)
})

export interface ParsedPresetFile {
  valid: { index: number; data: PresetData }[]
  invalid: { index: number; name?: string; reason: string }[]
}

/**
 * Validates the envelope (throws `INVALID_PRESET_FILE`) and each entry with `PresetInputSchema`.
 * Invalid entries are collected without failing the whole file; unknown fields are stripped.
 */
export function parsePresetFile(text: string): ParsedPresetFile {
  let json: unknown
  try {
    json = JSON.parse(text)
  } catch {
    throw new AppError('INVALID_PRESET_FILE', 'not-json')
  }
  const env = Envelope.safeParse(json)
  if (!env.success) throw new AppError('INVALID_PRESET_FILE', 'not-a-preset-file')

  const out: ParsedPresetFile = { valid: [], invalid: [] }
  env.data.presets.forEach((raw, index) => {
    const parsed = PresetInputSchema.safeParse(raw)
    if (parsed.success) out.valid.push({ index, data: parsed.data })
    else {
      const name = (raw as { name?: unknown } | null)?.name
      out.invalid.push({
        index,
        ...(typeof name === 'string' ? { name } : {}),
        reason: parsed.error.issues.map((i) => i.path.join('.') || i.message).join(', ')
      })
    }
  })
  return out
}
