import { beforeEach, describe, expect, it } from 'vitest'
import { logOperations, type LogAccess } from './logs.operations'
import { mediaOperations } from './media.operations'
import type { FilePicker } from './ports'
import { presetOperations } from './presets.operations'
import { fakeFilePicker, invoker } from './test-utils'

let files: ReturnType<typeof fakeFilePicker>

const setup = (lang: 'en' | 'pt-BR'): ReturnType<typeof invoker> => {
  const language = async (): Promise<'en' | 'pt-BR'> => lang
  return invoker(
    [
      ...logOperations({
        language,
        logs: { file: () => '/logs/main.log', keep: 1 } as unknown as LogAccess,
        opener: { openPath: async () => true }
      }),
      ...mediaOperations({ language } as unknown as Parameters<typeof mediaOperations>[0]),
      ...presetOperations({
        language,
        presets: { exportPresets: async () => ({ presets: [{ name: 'Anime' }] }) }
      } as unknown as Parameters<typeof presetOperations>[0])
    ],
    { files: files as unknown as FilePicker }
  )
}

describe('native dialogs follow the app language', () => {
  beforeEach(() => {
    files = fakeFilePicker()
  })

  it.each([
    ['en', 'Export logs'],
    ['pt-BR', 'Exportar logs']
  ] as const)('log export title in %s', async (lang, title) => {
    await setup(lang).invoke('logs:export')
    expect(files.saveFile).toHaveBeenCalledWith(expect.objectContaining({ title }))
  })

  it.each([
    ['en', 'subtitle', 'Subtitles'],
    ['pt-BR', 'subtitle', 'Legendas'],
    ['en', 'any', 'Video and subtitles'],
    ['pt-BR', 'any', 'Vídeos e legendas'],
    ['en', 'media', 'Video (MKV, MP4)'],
    ['pt-BR', 'media', 'Vídeo (MKV, MP4)']
  ] as const)('file filter in %s for %s', async (lang, kind, name) => {
    await setup(lang).invoke('dialog:open-files', { kind })
    expect(files.openFiles.mock.calls[0][0].filters[0].name).toBe(name)
  })

  it('the video filter accepts MKV and MP4', async () => {
    await setup('en').invoke('dialog:open-files', { kind: 'media' })
    expect(files.openFiles.mock.calls[0][0].filters[0].extensions).toEqual(['mkv', 'mp4'])
  })

  it.each([
    ['en', 'BakaSub presets'],
    ['pt-BR', 'Presets do BakaSub']
  ] as const)('preset file filter in %s, on export and import', async (lang, name) => {
    const { invoke } = setup(lang)
    await invoke('presets:export', { ids: ['a'] })
    await invoke('presets:import')
    expect(files.saveFile.mock.calls[0][0].filters[0].name).toBe(name)
    expect(files.openFiles.mock.calls[0][0].filters[0].name).toBe(name)
  })

  it('a cancelled dialog writes nothing and returns no path', async () => {
    const { invoke } = setup('en')
    await expect(invoke('logs:export')).resolves.toEqual({ path: null })
    await expect(invoke('presets:export', { ids: ['a'] })).resolves.toEqual({
      path: null,
      count: 0
    })
    await expect(invoke('presets:import')).resolves.toEqual({
      path: null,
      imported: [],
      skipped: []
    })
    await expect(invoke('dialog:open-files', { kind: 'any' })).resolves.toEqual({ paths: [] })
    await expect(invoke('dialog:choose-output-dir')).resolves.toEqual({ path: null })
  })
})
