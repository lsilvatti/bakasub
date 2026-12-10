import { readFile, stat, writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { AppError } from '../errors'
import { MAX_PRESET_FILE_BYTES } from '../presets/preset-file'
import type { PresetService } from '../presets/preset.service'
import { PresetInputSchema } from '../presets/preset.schema'
import { dialogText } from '../services/dialog-texts'
import type { UiLanguage } from '../services/ui-language'
import { defineOperation, type AnyOperation } from './operation'
import type { FileFilter } from './ports'

const id = z.string().min(1).max(64)
const jsonFilter = (lang: UiLanguage): FileFilter[] => [
  { name: dialogText(lang).presetFiles, extensions: ['json'] }
]

/** Suggested filename for save dialogs or HTTP downloads, stripped of invalid characters. */
export function suggestedPresetFilename(names: readonly string[]): string {
  const base = names.length === 1 ? names[0] : 'bakasub-presets'
  // eslint-disable-next-line no-control-regex -- control characters are invalid in filenames
  return `${base.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').slice(0, 80)}.json`
}

/** Serializes the requested presets with a suggested filename for saving or download. */
export async function exportPresetsText(
  presets: Pick<PresetService, 'exportPresets'>,
  ids: readonly string[]
): Promise<{ filename: string; text: string; count: number }> {
  const file = await presets.exportPresets(ids)
  return {
    filename: suggestedPresetFilename(file.presets.map((p) => p.name)),
    text: `${JSON.stringify(file, null, 2)}\n`,
    count: file.presets.length
  }
}

/** Enforces the byte size limit and imports the payload via `PresetService`. */
export async function importPresetsText(
  presets: Pick<PresetService, 'importPresets'>,
  text: string,
  onConflict?: 'rename' | 'skip'
): Promise<Awaited<ReturnType<PresetService['importPresets']>>> {
  if (Buffer.byteLength(text, 'utf8') > MAX_PRESET_FILE_BYTES)
    throw new AppError('INVALID_PRESET_FILE', 'too-large')
  return presets.importPresets(text, { onConflict })
}

export function presetOperations(deps: {
  presets: PresetService
  language: () => Promise<UiLanguage>
}): AnyOperation[] {
  return [
    defineOperation('presets:list', { handle: () => deps.presets.list() }),
    defineOperation('presets:create', {
      input: PresetInputSchema,
      handle: (preset) => deps.presets.create(preset)
    }),
    defineOperation('presets:update', {
      input: z.object({ id, preset: PresetInputSchema }),
      handle: ({ id, preset }) => deps.presets.update(id, preset)
    }),
    defineOperation('presets:duplicate', {
      input: z.object({ id, name: z.string().trim().min(1).max(80).optional() }),
      handle: ({ id, name }) => deps.presets.duplicate(id, name)
    }),
    defineOperation('presets:delete', {
      input: z.object({ id }),
      handle: async ({ id }) => {
        await deps.presets.delete(id)
        return { deleted: true as const }
      }
    }),

    // File paths come exclusively from the host FilePicker; callers never supply a path.
    defineOperation('presets:export', {
      input: z.object({ ids: z.array(id).min(1).max(500) }),
      handle: async ({ ids }, ctx) => {
        const exported = await exportPresetsText(deps.presets, ids)
        const path = await ctx.files.saveFile({
          defaultPath: exported.filename,
          filters: jsonFilter(await deps.language())
        })
        if (!path) return { path: null, count: 0 }
        await writeFile(path, exported.text, 'utf8')
        return { path, count: exported.count }
      }
    }),
    defineOperation('presets:import', {
      input: z.object({ onConflict: z.enum(['rename', 'skip']).optional() }),
      handle: async ({ onConflict }, ctx) => {
        const [path] = await ctx.files.openFiles({ filters: jsonFilter(await deps.language()) })
        if (!path) return { path: null, imported: [], skipped: [] }
        const st = await stat(path)
        if (!st.isFile() || st.size > MAX_PRESET_FILE_BYTES)
          throw new AppError('INVALID_PRESET_FILE', st.isFile() ? 'too-large' : 'not-a-file')
        const result = await importPresetsText(
          deps.presets,
          await readFile(path, 'utf8'),
          onConflict
        )
        return { path, ...result }
      }
    })
  ]
}
