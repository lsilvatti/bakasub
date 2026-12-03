import { readFile, stat, writeFile } from 'node:fs/promises'
import { z } from 'zod'
import { AppError } from '../errors'
import { MAX_PRESET_FILE_BYTES } from '../presets/preset-file'
import type { PresetService } from '../presets/preset.service'
import { PresetInputSchema } from '../presets/preset.schema'
import { dialogText } from '../services/dialog-texts'
import type { ConsentLanguage } from '../services/sidecar-consent-text'
import { defineOperation, type AnyOperation } from './operation'
import type { FileFilter } from './ports'

const id = z.string().min(1).max(64)
const jsonFilter = (lang: ConsentLanguage): FileFilter[] => [
  { name: dialogText(lang).presetFiles, extensions: ['json'] }
]

/** Nome sugerido no diálogo de salvar ou no download HTTP (sem caracteres inválidos). */
export function suggestedPresetFilename(names: readonly string[]): string {
  const base = names.length === 1 ? names[0] : 'bakasub-presets'
  // eslint-disable-next-line no-control-regex -- controles são inválidos em nomes de arquivo
  return `${base.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, '_').slice(0, 80)}.json`
}

/** Serializa os presets pedidos com o nome sugerido para gravação ou download. */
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

/** Valida o limite de bytes e importa o conteúdo usando o `PresetService`. */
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
  language: () => Promise<ConsentLanguage>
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

    // Arquivos só pelo FilePicker do host: o caller nunca escolhe um caminho.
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
