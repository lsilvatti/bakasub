import { beforeEach, describe, expect, it, vi } from 'vitest'

type Opts = { handle(payload: unknown, event: unknown): Promise<unknown> }
const registered = new Map<string, Opts>()
vi.mock('../create-handler', () => ({
  createHandler: (channel: string, opts: Opts) => registered.set(channel, opts)
}))

const showOpenDialog = vi.fn()
const showSaveDialog = vi.fn()
vi.mock('electron', () => ({
  BrowserWindow: { fromWebContents: () => null },
  dialog: {
    showOpenDialog: (options: unknown) => showOpenDialog(options),
    showSaveDialog: (options: unknown) => showSaveDialog(options)
  },
  shell: {}
}))
vi.mock('../../logging/logger', () => ({
  LOG_FILES_KEPT: 1,
  logFile: () => '/logs/main.log',
  logger: {},
  redactor: {},
  watchLogs: () => undefined
}))

import { registerLogHandlers } from './logs.handler'
import { registerMediaHandlers } from './media.handler'
import { registerPresetHandlers } from './presets.handler'

const invoke = (channel: string, payload: unknown = {}): Promise<unknown> =>
  registered.get(channel)!.handle(payload, { sender: {} })

const register = (lang: 'en' | 'pt-BR'): void => {
  const language = async (): Promise<'en' | 'pt-BR'> => lang
  registerLogHandlers({ language })
  registerMediaHandlers({ language } as unknown as Parameters<typeof registerMediaHandlers>[0])
  registerPresetHandlers({
    language,
    presets: { exportPresets: async () => ({ presets: [{ name: 'Anime' }] }) }
  } as unknown as Parameters<typeof registerPresetHandlers>[0])
}

describe('native dialogs follow the app language', () => {
  beforeEach(() => {
    registered.clear()
    showOpenDialog.mockReset().mockResolvedValue({ canceled: true, filePaths: [] })
    showSaveDialog.mockReset().mockResolvedValue({ canceled: true })
  })

  it.each([
    ['en', 'Export logs'],
    ['pt-BR', 'Exportar logs']
  ] as const)('log export title in %s', async (lang, title) => {
    register(lang)
    await invoke('logs:export')
    expect(showSaveDialog).toHaveBeenCalledWith(expect.objectContaining({ title }))
  })

  it.each([
    ['en', 'subtitle', 'Subtitles'],
    ['pt-BR', 'subtitle', 'Legendas'],
    ['en', 'any', 'Video and subtitles'],
    ['pt-BR', 'any', 'Vídeos e legendas'],
    ['en', 'media', 'Video (MKV, MP4)'],
    ['pt-BR', 'media', 'Vídeo (MKV, MP4)']
  ] as const)('file filter in %s for %s', async (lang, kind, name) => {
    register(lang)
    await invoke('dialog:open-files', { kind })
    expect(showOpenDialog.mock.calls[0][0].filters[0].name).toBe(name)
  })

  it('the video filter accepts MKV and MP4', async () => {
    register('en')
    await invoke('dialog:open-files', { kind: 'media' })
    expect(showOpenDialog.mock.calls[0][0].filters[0].extensions).toEqual(['mkv', 'mp4'])
  })

  it.each([
    ['en', 'BakaSub presets'],
    ['pt-BR', 'Presets do BakaSub']
  ] as const)('preset file filter in %s, on export and import', async (lang, name) => {
    register(lang)
    await invoke('presets:export', { ids: ['a'] })
    await invoke('presets:import')
    expect(showSaveDialog.mock.calls[0][0].filters[0].name).toBe(name)
    expect(showOpenDialog.mock.calls[0][0].filters[0].name).toBe(name)
  })
})
