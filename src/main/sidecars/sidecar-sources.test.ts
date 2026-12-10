import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { SidecarReport, SidecarToolStatus } from '../../shared/ipc-contract'
import { AppError } from '../errors'
import { InstalledRegistry } from './installed-registry'
import { LastUsedStore } from './last-used-store'
import { SidecarManager } from './sidecar-manager'
import { SystemToolDetector } from './system-tools'
import { ToolInspector } from './tool-inspector'
import type { InstallUnit } from './types'

vi.mock('../config/remote', () => ({ remote: { sidecarManifestUrl: 'x' } }))

const NAMES = ['ffmpeg', 'mkvextract', 'mkvmerge'] as const
type Name = (typeof NAMES)[number]

/** On a Windows host the temp paths carry `C:`, which a `:`-separated PATH cannot hold. */
const platforms = process.platform === 'win32' ? ['win32'] : ['linux', 'win32']

const MKV_SHA = 'b'.repeat(64)
const FF_SHA = 'a'.repeat(64)

describe.each(platforms)('SidecarManager with system tools (%s)', (platform) => {
  let root: string
  const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }

  const exe = (name: string): string => (platform === 'win32' ? `${name}.exe` : name)
  const shaOf = (name: Name): string => (name === 'ffmpeg' ? FF_SHA : MKV_SHA)
  const versionOf = (name: Name): string => (name === 'ffmpeg' ? '9.0.2' : '103.0')
  const archiveType = (name: Name): '7z' | 'appimage' =>
    name !== 'ffmpeg' && platform === 'linux' ? 'appimage' : '7z'

  const manifest = {
    updatedAt: 'now',
    tools: NAMES.map((name) => ({
      name,
      version: versionOf(name),
      artifacts: {
        [platform]: {
          x64: {
            url: `https://h/${shaOf(name)}`,
            sha256: shaOf(name),
            archiveType: archiveType(name),
            binaryRelativePath: `bin/${exe(name)}`
          }
        }
      }
    }))
  }

  const systemPath = (name: Name): string => join(root, 'system', exe(name))
  const downloadedPath = (name: Name): string =>
    join(root, 'bin', 'archives', shaOf(name), 'bin', exe(name))

  const write = async (path: string, content: string): Promise<void> => {
    await mkdir(dirname(path), { recursive: true })
    await writeFile(path, content)
  }

  /** Fake executables print their own content; `crash` exits with an error. */
  const system = async (name: Name, version = versionOf(name)): Promise<void> =>
    write(
      systemPath(name),
      version === 'crash'
        ? 'crash'
        : name === 'ffmpeg'
          ? `ffmpeg version ${version} Copyright`
          : `${name} v${version} ('x')`
    )

  const registry = (): InstalledRegistry =>
    new InstalledRegistry(join(root, 'bin', 'installed.json'), log)

  const download = async (name: Name, body = 'ok', version = versionOf(name)): Promise<void> => {
    await write(downloadedPath(name), body)
    await registry().update((tools) => {
      tools[name] = {
        version,
        archiveSha256: shaOf(name),
        archiveType: archiveType(name),
        binaryRelativePath: `bin/${exe(name)}`,
        installedAt: 'then'
      }
    })
  }

  const runner = {
    run: vi.fn(async (command: string) => {
      const body = await readFile(command, 'utf8')
      return body === 'crash'
        ? { code: 127, stdout: '', stderr: 'boom' }
        : { code: 0, stdout: body, stderr: '' }
    })
  }

  const installUnit = vi.fn(async (unit: InstallUnit) => {
    for (const t of unit.tools) await download(t.name as Name)
  })
  const confirmDownload = vi.fn(async () => true)
  const emitChanged = vi.fn()

  /** A new instance is a new launch of the app: only the disk survives. */
  const boot = (o: { offline?: Error } = {}): SidecarManager =>
    new SidecarManager({
      manifests: {
        load: async () => {
          if (o.offline) throw o.offline
          return { data: manifest, offline: false }
        }
      } as never,
      registry: registry(),
      installer: {
        installUnit,
        collectGarbage: vi.fn(),
        archiveDir: (sha: string) => join(root, 'bin', 'archives', sha)
      } as never,
      system: new SystemToolDetector({
        platform,
        env: { PATH: join(root, 'system') },
        inspector: inspector(),
        log
      }),
      inspector: inspector(),
      lastUsed: new LastUsedStore(join(root, 'bin', 'last-used.json'), log),
      consent: { confirmDownload },
      dirs: { root: join(root, 'bin') } as never,
      platform,
      arch: 'x64',
      emitProgress: () => {},
      emitChanged,
      log
    })
  const inspector = (): ToolInspector => new ToolInspector(runner, log)

  const tool = (report: SidecarReport, name: Name): SidecarToolStatus =>
    report.tools.find((t) => t.name === name)!

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), 'sources-'))
    vi.clearAllMocks()
  })
  afterEach(async () => {
    await rm(root, { recursive: true, force: true })
  })

  it('uses all three system tools with nothing to download even when a downloaded copy exists', async () => {
    for (const n of NAMES) await system(n)
    await download('mkvmerge')
    const manager = boot()
    const report = await manager.check()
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
    expect(await manager.resolve('mkvmerge')).toEqual({
      name: 'mkvmerge',
      source: 'system',
      version: '103.0',
      path: systemPath('mkvmerge'),
      env: {}
    })
    expect(await manager.install([...NAMES])).toEqual({ outcome: 'installed', tools: [] })
    expect(confirmDownload).not.toHaveBeenCalled()
  })

  it('logs the source, path, and version of each tool', async () => {
    await system('mkvmerge')
    await download('mkvextract')
    await boot().check()
    const lines = log.info.mock.calls.map((c) => String(c[0]))
    expect(lines).toContain(
      `ferramenta de vídeo mkvmerge: origem=system caminho=${systemPath('mkvmerge')} versão=103.0`
    )
    expect(lines).toContain(
      `ferramenta de vídeo mkvextract: origem=downloaded caminho=${downloadedPath('mkvextract')} versão=103.0`
    )
    expect(lines).toContain('ferramenta de vídeo ffmpeg: origem=nenhuma caminho=- versão=-')
  })

  it.each(['102.0', 'crash'])(
    'rejected system tool (%s): falls back to the downloaded copy with its environment',
    async (version) => {
      await system('mkvmerge', version)
      await download('mkvmerge')
      const manager = boot()
      expect(tool(await manager.check(), 'mkvmerge')).toMatchObject({
        state: 'ok',
        source: 'downloaded',
        path: downloadedPath('mkvmerge'),
        lost: null
      })
      const resolved = await manager.resolve('mkvmerge')
      expect(resolved).toMatchObject({ source: 'downloaded', path: downloadedPath('mkvmerge') })
      if (platform === 'linux' && process.platform === 'linux')
        expect(resolved.env['LD_LIBRARY_PATH']).toContain(join('usr', 'lib'))
    }
  )

  it.each(['102.0', 'crash'])(
    'rejected system tool (%s) without a downloaded copy: reports missing without a lost warning',
    async (version) => {
      await system('mkvmerge', version)
      const manager = boot()
      const report = await manager.check()
      expect(report.ready).toBe(false)
      expect(tool(report, 'mkvmerge')).toMatchObject({
        state: 'missing',
        source: null,
        path: null,
        installedVersion: null,
        lost: null
      })
      await expect(manager.resolve('mkvmerge')).rejects.toMatchObject({ code: 'SIDECAR_MISSING' })
      expect(emitChanged).toHaveBeenCalled()
    }
  )

  it('marks ready with mixed sources: system, downloaded, and missing optional ffmpeg', async () => {
    await system('mkvmerge', '104.0')
    await download('mkvextract')
    const report = await boot().check()
    expect(report.ready).toBe(true)
    expect(tool(report, 'mkvmerge')).toMatchObject({ source: 'system', required: true })
    expect(tool(report, 'mkvextract')).toMatchObject({ source: 'downloaded', required: true })
    expect(tool(report, 'ffmpeg')).toMatchObject({
      state: 'missing',
      source: null,
      required: false,
      lost: null
    })
  })

  describe('disappeared after being used', () => {
    const useSystem = async (): Promise<void> => {
      for (const n of NAMES) await system(n)
      await boot().check()
    }

    it('uninstalled: warns which tool and where on every boot without downloading anything', async () => {
      await useSystem()
      await rm(systemPath('mkvmerge'))
      for (let launch = 0; launch < 2; launch++) {
        const report = await boot().check()
        expect(report.ready).toBe(false)
        expect(tool(report, 'mkvmerge').lost).toEqual({
          reason: 'not-found',
          source: 'system',
          path: systemPath('mkvmerge'),
          foundVersion: null,
          minimumVersion: null
        })
      }
      expect(installUnit).not.toHaveBeenCalled()
      expect(confirmDownload).not.toHaveBeenCalled()
    })

    it('stopped running', async () => {
      await useSystem()
      await system('mkvmerge', 'crash')
      expect(tool(await boot().check(), 'mkvmerge').lost).toMatchObject({
        reason: 'not-running',
        source: 'system'
      })
    })

    it('downgraded to an older version', async () => {
      await useSystem()
      await system('mkvmerge', '90.0')
      expect(tool(await boot().check(), 'mkvmerge').lost).toMatchObject({
        reason: 'too-old',
        foundVersion: '90.0',
        minimumVersion: '103.0'
      })
    })

    it('switches to a valid downloaded copy without warning and warns if that copy disappears', async () => {
      await useSystem()
      await download('mkvmerge')
      await rm(systemPath('mkvmerge'))
      expect(tool(await boot().check(), 'mkvmerge')).toMatchObject({
        source: 'downloaded',
        lost: null
      })
      await rm(downloadedPath('mkvmerge'))
      expect(tool(await boot().check(), 'mkvmerge').lost).toMatchObject({
        reason: 'not-found',
        source: 'downloaded'
      })
    })

    it('treats a downloaded copy that no longer runs as missing', async () => {
      await download('mkvmerge', 'crash')
      const manager = boot()
      expect(tool(await manager.check(), 'mkvmerge')).toMatchObject({
        state: 'missing',
        lost: { reason: 'not-running', source: 'downloaded' }
      })
      await expect(manager.resolve('mkvmerge')).rejects.toBeInstanceOf(AppError)
    })

    it('treats missing optional ffmpeg as neither a warning nor a blocker', async () => {
      await useSystem()
      await rm(systemPath('ffmpeg'))
      const report = await boot().check()
      expect(report.ready).toBe(true)
      expect(tool(report, 'ffmpeg').lost).toBeNull()
    })

    it('clears the warning once the tool returns', async () => {
      await useSystem()
      await rm(systemPath('mkvmerge'))
      await boot().check()
      await system('mkvmerge')
      expect(tool(await boot().check(), 'mkvmerge').lost).toBeNull()
    })
  })

  it('does not cache the resolved path as truth: detects removal within the same session', async () => {
    await system('mkvmerge')
    const manager = boot()
    await manager.resolve('mkvmerge')
    await rm(systemPath('mkvmerge'))
    await expect(manager.resolve('mkvmerge')).rejects.toMatchObject({ code: 'SIDECAR_MISSING' })
  })

  it('allows system tools to work without a manifest when offline on first boot', async () => {
    await system('mkvmerge')
    await system('mkvextract')
    const report = await boot({ offline: new AppError('NETWORK', 'offline') }).check()
    expect(report).toMatchObject({ ready: true, offline: true })
    expect(tool(report, 'ffmpeg')).toMatchObject({ state: 'missing', required: false })
  })

  it('downloads only missing tools along with their archive sibling to keep the directory complete', async () => {
    await system('mkvmerge')
    const res = await boot().install(['mkvextract'])
    expect(installUnit).toHaveBeenCalledTimes(1)
    expect(installUnit.mock.calls[0][0].tools.map((t) => t.name)).toEqual([
      'mkvextract',
      'mkvmerge'
    ])
    expect(res).toEqual({ outcome: 'installed', tools: ['mkvextract', 'mkvmerge'] })
    const report = await boot().check()
    expect(tool(report, 'mkvmerge').source).toBe('system')
    expect(tool(report, 'mkvextract').source).toBe('downloaded')
  })

  it('downloads optional ffmpeg on its own when requested with consent (MP4 subtitles)', async () => {
    await system('mkvmerge')
    await system('mkvextract')
    const manager = boot()
    await expect(manager.resolve('ffmpeg')).rejects.toMatchObject({ code: 'SIDECAR_MISSING' })
    expect(await manager.install(['ffmpeg'])).toEqual({
      outcome: 'installed',
      tools: ['ffmpeg']
    })
    expect(confirmDownload).toHaveBeenCalledTimes(1)
    expect(installUnit.mock.calls[0][0].tools.map((t) => t.name)).toEqual(['ffmpeg'])
    await expect(manager.resolve('ffmpeg')).resolves.toMatchObject({ source: 'downloaded' })
  })

  it('marks a downloaded copy with a different version from the manifest as outdated', async () => {
    await download('mkvmerge', 'ok', '100.0')
    const manager = boot()
    expect(tool(await manager.check(), 'mkvmerge')).toMatchObject({
      state: 'outdated',
      source: 'downloaded',
      installedVersion: '100.0',
      requiredVersion: '103.0',
      lost: null
    })
    await expect(manager.resolve('mkvmerge')).resolves.toMatchObject({ version: '100.0' })
  })
})
