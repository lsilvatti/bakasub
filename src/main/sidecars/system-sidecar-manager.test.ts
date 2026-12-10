import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SidecarReport, SidecarToolStatus } from '../../shared/ipc-contract'
import { AppError } from '../errors'
import { createSidecarModule } from './create-sidecar-manager'
import { SystemSidecarManager } from './system-sidecar-manager'
import { SystemToolDetector } from './system-tools'
import { ToolInspector } from './tool-inspector'

const manifestClient = vi.hoisted(() => vi.fn())
const installer = vi.hoisted(() => vi.fn())
vi.mock('./manifest-client', () => ({ ManifestClient: manifestClient }))
vi.mock('./sidecar-installer', () => ({ SidecarInstaller: installer }))
vi.mock('../config/remote', () => ({ remote: { sidecarManifestUrl: 'x' } }))

type Name = 'ffmpeg' | 'mkvextract' | 'mkvmerge'
const NAMES: readonly Name[] = ['ffmpeg', 'mkvextract', 'mkvmerge']

let root: string
const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
const emitChanged = vi.fn()
const fetchSpy = vi.fn()

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'system-mode-'))
  vi.clearAllMocks()
  vi.stubGlobal('fetch', fetchSpy)
})
afterEach(async () => {
  vi.unstubAllGlobals()
  await rm(root, { recursive: true, force: true })
})

const systemPath = (name: Name): string => join(root, 'system', name)
const versionOf = (name: Name): string => (name === 'ffmpeg' ? '9.0.2' : '103.0')

/** Fake executables print their own content; `crash` exits with an error. */
async function system(name: Name, version = versionOf(name)): Promise<void> {
  await mkdir(join(root, 'system'), { recursive: true })
  await writeFile(
    systemPath(name),
    version === 'crash'
      ? 'crash'
      : name === 'ffmpeg'
        ? `ffmpeg version ${version} Copyright`
        : `${name} v${version} ('x')`
  )
}

const runner = {
  run: vi.fn(async (command: string) => {
    const body = await readFile(command, 'utf8')
    return body === 'crash'
      ? { code: 127, stdout: '', stderr: 'boom' }
      : { code: 0, stdout: body, stderr: '' }
  })
}

const manager = (): SystemSidecarManager =>
  new SystemSidecarManager({
    system: new SystemToolDetector({
      platform: 'linux',
      env: { PATH: join(root, 'system') },
      inspector: new ToolInspector(runner, log),
      log
    }),
    emitChanged,
    log
  })

const tool = (report: SidecarReport, name: Name): SidecarToolStatus =>
  report.tools.find((t) => t.name === name)!

const errorOf = async (p: Promise<unknown>): Promise<AppError> => {
  const err = await p.then(
    () => null,
    (e: unknown) => e
  )
  expect(err).toBeInstanceOf(AppError)
  return err as AppError
}

describe('SystemSidecarManager (system mode)', () => {
  it('reports ready with system source and no extra LD_LIBRARY_PATH when tools are present', async () => {
    for (const n of NAMES) await system(n)
    const m = manager()
    const report = await m.check()
    expect(report.ready).toBe(true)
    for (const n of NAMES) {
      expect(tool(report, n)).toMatchObject({
        state: 'ok',
        source: 'system',
        path: systemPath(n),
        installedVersion: versionOf(n),
        lost: null
      })
    }
    expect(await m.resolve('mkvmerge')).toEqual({
      name: 'mkvmerge',
      source: 'system',
      version: '103.0',
      path: systemPath('mkvmerge'),
      env: {}
    })
    expect(log.error).not.toHaveBeenCalled()
  })

  it('reports not ready with no install offer and actionable error when a required tool is missing', async () => {
    await system('mkvextract')
    const m = manager()
    const report = await m.check()
    expect(report.ready).toBe(false)
    // `unsupported` is the state for which the interface offers no download.
    expect(tool(report, 'mkvmerge')).toMatchObject({
      state: 'unsupported',
      source: null,
      path: null,
      requiredVersion: '103.0',
      lost: null
    })
    expect(log.error).toHaveBeenCalledWith(
      'mkvmerge não encontrado no PATH. Instale o mkvtoolnix 103.0 ou mais recente na imagem ou no PATH (o servidor não baixa ferramentas).'
    )

    const err = await errorOf(m.resolve('mkvmerge'))
    expect(err.code).toBe('SIDECAR_MISSING')
    expect(err.message).toContain('Instale o mkvtoolnix')
    expect(emitChanged).toHaveBeenCalledOnce()
  })

  it('treats missing optional ffmpeg as non-blocking and logs a warning instead of an error', async () => {
    await system('mkvmerge')
    await system('mkvextract')
    const m = manager()
    const report = await m.check()
    expect(report.ready).toBe(true)
    expect(tool(report, 'ffmpeg')).toMatchObject({ state: 'unsupported', source: null })
    expect(log.error).not.toHaveBeenCalled()
    expect(log.warn).toHaveBeenCalledWith(expect.stringContaining('Instale o ffmpeg 9.0.2'))
    expect((await errorOf(m.resolve('ffmpeg'))).code).toBe('SIDECAR_MISSING')
  })

  it('rejects versions below the minimum with found version, path, and minimum', async () => {
    await system('mkvmerge', '102.0')
    const err = await errorOf(manager().resolve('mkvmerge'))
    expect(err.code).toBe('SIDECAR_MISSING')
    expect(err.message).toBe(
      `mkvmerge 102.0 em ${systemPath('mkvmerge')} é anterior à versão mínima 103.0. Instale o mkvtoolnix 103.0 ou mais recente na imagem ou no PATH (o servidor não baixa ferramentas).`
    )
  })

  it('rejects a non-executable binary with its path', async () => {
    await system('mkvmerge', 'crash')
    const err = await errorOf(manager().resolve('mkvmerge'))
    expect(err.message).toContain(
      `mkvmerge em ${systemPath('mkvmerge')} não executou ou não informou a versão.`
    )
  })

  it('rejects install without asking consent and makes gc and cancel no-ops', async () => {
    const m = manager()
    const err = await errorOf(m.install(['mkvmerge']))
    expect(err.code).toBe('UNSUPPORTED_PLATFORM')
    await expect(m.collectGarbage()).resolves.toBeUndefined()
    expect(m.cancel()).toBe(false)
  })
})

describe('createSidecarModule', () => {
  const options = (env: NodeJS.ProcessEnv): Parameters<typeof createSidecarModule>[0] => ({
    binDir: join(root, 'bin'),
    cacheDir: join(root, 'cache'),
    sevenZipPath: '7za',
    consent: { confirmDownload: vi.fn(async () => true) },
    emitProgress: vi.fn(),
    log,
    platform: 'linux',
    arch: 'x64',
    env
  })

  it('system mode: skips manifest, installer, downloads, and pruning', async () => {
    const { manager: m, mode } = createSidecarModule({
      ...options({ PATH: join(root, 'system') }),
      mode: 'system'
    })
    expect(mode).toBe('system')
    expect(m).toBeInstanceOf(SystemSidecarManager)
    await m.check()
    await m.collectGarbage()
    await m.install(['mkvmerge']).catch(() => undefined)
    await m.resolve('mkvmerge').catch(() => undefined)
    expect(manifestClient).not.toHaveBeenCalled()
    expect(installer).not.toHaveBeenCalled()
    expect(fetchSpy).not.toHaveBeenCalled()
  })

  it('defaults to managed mode like desktop when mode is omitted', () => {
    const { mode } = createSidecarModule(options({ PATH: '' }))
    expect(mode).toBe('managed')
    expect(manifestClient).toHaveBeenCalledOnce()
    expect(installer).toHaveBeenCalledOnce()
  })
})
