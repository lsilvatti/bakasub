import { chmod, mkdir, mkdtemp, rm, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { findOnPath } from './path-lookup'
import { ProcessRunner } from './process-runner'
import { SystemToolDetector } from './system-tools'
import { ToolInspector } from './tool-inspector'
import { meetsMinimum, parseToolVersion } from './tool-catalog'

const log = { info: vi.fn(), warn: vi.fn(), error: vi.fn() }
/** On a Windows host the temp paths carry `C:`, which a `:`-separated PATH cannot hold. */
const platforms = process.platform === 'win32' ? ['win32'] : ['linux', 'win32']

const banner = (tool: string, version: string): string =>
  tool === 'ffmpeg'
    ? `ffmpeg version ${version} Copyright (c) 2000-2026 the FFmpeg developers`
    : `${tool} v${version} ('The Darkness') 64-bit`

let root: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'systool-'))
})
afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

/** A fake executable: its content is what the fake runner below prints. */
async function put(dir: string, file: string, content: string): Promise<string> {
  await mkdir(join(root, dir), { recursive: true })
  const path = join(root, dir, file)
  await writeFile(path, content)
  return path
}

const fakeRunner = {
  run: vi.fn(async (command: string) => {
    const { readFile } = await import('node:fs/promises')
    const body = await readFile(command, 'utf8')
    if (body === 'crash') return { code: 127, stdout: '', stderr: 'error while loading libs' }
    if (body === 'spawn-error') throw Object.assign(new Error('spawn EACCES'), { code: 'EACCES' })
    return { code: 0, stdout: `${body}\n`, stderr: '' }
  })
}

describe('tool versions', () => {
  it.each([
    ['mkvmerge', "mkvmerge v103.0 ('The Darkness') 64-bit", '103.0'],
    ['mkvextract', "mkvextract v104.0.1 ('x') 64-bit", '104.0.1'],
    ['ffmpeg', 'ffmpeg version 9.0.2-essentials_build-www.gyan.dev Copyright', '9.0.2'],
    ['ffmpeg', 'ffmpeg version n9.1 Copyright', '9.1'],
    ['ffmpeg', 'ffmpeg version 6.1.1-3ubuntu5 Copyright', '6.1.1']
  ])('parses %s version from: %s', (tool, output, version) => {
    expect(parseToolVersion(tool, output)).toBe(version)
  })

  it.each([
    ['ffmpeg', 'ffmpeg version N-118000-gabc123 Copyright'],
    ['ffmpeg', 'ffmpeg version 2026-01-01-git-1234-full_build Copyright'],
    ['mkvmerge', "mkvextract v103.0 ('x')"],
    ['mkvmerge', 'command not found'],
    ['seconv', 'seconv 1.0']
  ])('returns null for unrecognized %s output: %s', (tool, output) => {
    expect(parseToolVersion(tool, output)).toBeNull()
  })

  it.each([
    ['103.0', '103.0', true],
    ['103', '103.0', true],
    ['104.0', '103.0', true],
    ['102.9', '103.0', false],
    ['9.1', '9.0.2', true],
    ['9.0', '9.0.2', false],
    ['10.0', '9.0.2', true]
  ])('%s meets minimum %s: %s', (version, minimum, expected) => {
    expect(meetsMinimum(version, minimum)).toBe(expected)
  })
})

describe.each(platforms)('findOnPath (%s)', (platform) => {
  const file = platform === 'win32' ? 'mkvmerge.exe' : 'mkvmerge'
  const sep = platform === 'win32' ? ';' : ':'

  it('returns absolute paths in PATH order', async () => {
    const a = await put('a', file, 'x')
    const b = await put('b', file, 'x')
    const env = { PATH: [join(root, 'vazio'), join(root, 'a'), join(root, 'b')].join(sep) }
    expect(await findOnPath('mkvmerge', { platform, env })).toEqual([a, b])
  })

  it('ignores empty or relative entries and directories matching the tool name', async () => {
    await mkdir(join(root, 'dir', file), { recursive: true })
    const env = { PATH: ['', '.', 'rel/bin', join(root, 'dir')].join(sep) }
    expect(await findOnPath('mkvmerge', { platform, env })).toEqual([])
  })

  it('returns nothing when PATH is missing', async () => {
    expect(await findOnPath('mkvmerge', { platform, env: {} })).toEqual([])
  })
})

describe('findOnPath on Windows', () => {
  it('reads `Path` and `PathExt` case-insensitively, strips quotes, and preserves order', async () => {
    const cmd = await put('Program Files', 'mkvmerge.cmd', 'x')
    const exe = await put('Program Files', 'mkvmerge.exe', 'x')
    const env = { Path: `"${join(root, 'Program Files')}"`, PathExt: '.CMD;.EXE' }
    expect(await findOnPath('mkvmerge', { platform: 'win32', env })).toEqual([cmd, exe])
  })

  it('uses Windows defaults without PATHEXT and ignores extensionless files', async () => {
    await put('bin', 'ffmpeg', 'x')
    const exe = await put('bin', 'ffmpeg.exe', 'x')
    const env = { PATH: join(root, 'bin') }
    expect(await findOnPath('ffmpeg', { platform: 'win32', env })).toEqual([exe])
  })
})

describe.each(platforms)('SystemToolDetector (%s)', (platform) => {
  const file = (name: string): string => (platform === 'win32' ? `${name}.exe` : name)
  const sep = platform === 'win32' ? ';' : ':'

  const detector = (dirs: string[], env: NodeJS.ProcessEnv = {}): SystemToolDetector =>
    new SystemToolDetector({
      platform,
      env: { ...env, PATH: dirs.map((d) => join(root, d)).join(sep) },
      inspector: new ToolInspector(fakeRunner, log),
      log
    })

  it.each([
    ['mkvmerge', '--version', '103.0'],
    ['mkvextract', '--version', '103.0'],
    ['ffmpeg', '-version', '9.0.2']
  ])('accepts valid %s, probing with %s and a timeout', async (name, flag, version) => {
    const path = await put('bin', file(name), banner(name, version))
    expect(await detector(['bin']).detect(name)).toEqual({
      found: true,
      path,
      version,
      env: {}
    })
    expect(fakeRunner.run).toHaveBeenCalledWith(
      path,
      [flag],
      expect.objectContaining({ timeoutMs: expect.any(Number) })
    )
  })

  it('--no-sidecar: ignores valid PATH tool without executing it', async () => {
    await put('bin', file('mkvmerge'), banner('mkvmerge', '103.0'))
    const ignoring = new SystemToolDetector({
      platform,
      env: { PATH: join(root, 'bin') },
      inspector: new ToolInspector(fakeRunner, log),
      log,
      ignoreInstalled: true
    })
    expect(await ignoring.detect('mkvmerge')).toMatchObject({ found: false, reason: 'not-found' })
    expect(fakeRunner.run).not.toHaveBeenCalled()
  })

  it('rejects versions below the minimum and reports the found version', async () => {
    const path = await put('bin', file('mkvmerge'), banner('mkvmerge', '102.0'))
    expect(await detector(['bin']).detect('mkvmerge')).toEqual({
      found: false,
      reason: 'too-old',
      path,
      version: '102.0',
      minimumVersion: '103.0'
    })
  })

  it.each(['crash', 'spawn-error', 'saída sem versão'])(
    'rejects a binary that fails to run or omits its version: %s',
    async (content) => {
      const path = await put('bin', file('mkvmerge'), content)
      expect(await detector(['bin']).detect('mkvmerge')).toMatchObject({
        found: false,
        reason: 'not-running',
        path
      })
    }
  )

  it('continues to the next PATH entry when the first one is unsuitable', async () => {
    await put('velho', file('mkvmerge'), banner('mkvmerge', '90.0'))
    const good = await put('novo', file('mkvmerge'), banner('mkvmerge', '103.0'))
    expect(await detector(['velho', 'novo']).detect('mkvmerge')).toMatchObject({
      found: true,
      path: good
    })
  })

  it('reports not-found when missing and never detects unknown tools from system', async () => {
    expect(await detector(['bin']).detect('mkvmerge')).toEqual({
      found: false,
      reason: 'not-found',
      path: null,
      version: null,
      minimumVersion: '103.0'
    })
    await put('bin', file('seconv'), 'seconv 1.0')
    expect(await detector(['bin']).detect('seconv')).toMatchObject({ found: false })
    expect(fakeRunner.run).not.toHaveBeenCalled()
  })

  it('caches the probe until the file changes or a fresh probe is requested', async () => {
    const path = await put('bin', file('mkvmerge'), banner('mkvmerge', '103.0'))
    const d = detector(['bin'])
    await Promise.all([d.detect('mkvmerge'), d.detect('mkvmerge')])
    await d.detect('mkvmerge')
    expect(fakeRunner.run).toHaveBeenCalledTimes(1)

    await d.detect('mkvmerge', { fresh: true })
    expect(fakeRunner.run).toHaveBeenCalledTimes(2)

    await writeFile(path, 'crash')
    await utimes(path, new Date(), new Date(Date.now() + 5000))
    expect(await d.detect('mkvmerge')).toMatchObject({ found: false, reason: 'not-running' })
  })

  it('does not cache failures so a tool installed later is found', async () => {
    const d = detector(['bin'])
    expect(await d.detect('mkvmerge')).toMatchObject({ found: false })
    await put('bin', file('mkvmerge'), banner('mkvmerge', '103.0'))
    expect(await d.detect('mkvmerge')).toMatchObject({ found: true })
  })
})

describe('default MKVToolNix installation on Windows', () => {
  const detector = (platform: string, env: NodeJS.ProcessEnv): SystemToolDetector =>
    new SystemToolDetector({
      platform,
      env,
      inspector: new ToolInspector(fakeRunner, log),
      log
    })
  const programFiles = (): string => join(root, 'Program Files')
  const installed = (name: string, version = '103.0'): Promise<string> =>
    put(join('Program Files', 'MKVToolNix'), `${name}.exe`, banner(name, version))

  it.each(['mkvmerge', 'mkvextract'])('finds %s outside PATH', async (name) => {
    const path = await installed(name)
    const env = { PATH: join(root, 'bin'), programfiles: programFiles() }
    expect(await detector('win32', env).detect(name)).toMatchObject({ found: true, path })
  })

  it('prefers PATH first, but an unsuitable PATH binary does not hide the standard install', async () => {
    const standard = await installed('mkvmerge')
    const env = { PATH: join(root, 'bin'), ProgramFiles: programFiles() }
    await put('bin', 'mkvmerge.exe', banner('mkvmerge', '104.0'))
    expect(await detector('win32', env).detect('mkvmerge')).toMatchObject({ version: '104.0' })
    await put('bin', 'mkvmerge.exe', banner('mkvmerge', '90.0'))
    expect(await detector('win32', env).detect('mkvmerge', { fresh: true })).toMatchObject({
      found: true,
      path: standard
    })
  })

  it('enforces the same minimum version', async () => {
    const path = await installed('mkvmerge', '102.0')
    const env = { ProgramFiles: programFiles() }
    expect(await detector('win32', env).detect('mkvmerge')).toMatchObject({
      found: false,
      reason: 'too-old',
      path
    })
  })

  it('does not look for ffmpeg there, nor use the folder off Windows or without ProgramFiles', async () => {
    await installed('ffmpeg', '9.0.2')
    await installed('mkvmerge')
    const env = { ProgramFiles: programFiles() }
    expect(await detector('win32', env).detect('ffmpeg')).toMatchObject({ found: false })
    expect(await detector('linux', env).detect('mkvmerge')).toMatchObject({ found: false })
    expect(await detector('win32', {}).detect('mkvmerge')).toMatchObject({ found: false })
    expect(fakeRunner.run).not.toHaveBeenCalled()
  })
})

describe('system tool environment', () => {
  it.runIf(process.platform !== 'win32')(
    'strips the app AppImage libraries from LD_LIBRARY_PATH on Linux',
    async () => {
      await put('bin', 'mkvmerge', banner('mkvmerge', '103.0'))
      const d = new SystemToolDetector({
        platform: 'linux',
        env: {
          PATH: join(root, 'bin'),
          APPDIR: '/tmp/.mount_Baka',
          LD_LIBRARY_PATH: '/tmp/.mount_Baka/usr/lib:/opt/lib:'
        },
        inspector: new ToolInspector(fakeRunner, log),
        log
      })
      expect(await d.detect('mkvmerge')).toMatchObject({ env: { LD_LIBRARY_PATH: '/opt/lib' } })
    }
  )
})

describe.runIf(process.platform !== 'win32')('with real processes', () => {
  const script = async (dir: string, name: string, body: string): Promise<string> => {
    const path = await put(dir, name, `#!/bin/sh\n${body}\n`)
    await chmod(path, 0o755)
    return path
  }
  const real = (dirs: string[], timeoutMs?: number): SystemToolDetector =>
    new SystemToolDetector({
      platform: process.platform,
      env: { PATH: dirs.map((d) => join(root, d)).join(delimiter) },
      inspector: new ToolInspector(new ProcessRunner(log), log, timeoutMs),
      log
    })

  it('executes the binary without a shell and reads its version', async () => {
    const path = await script('bin com espaço', 'mkvmerge', `echo "mkvmerge v103.0 ('x') 64-bit"`)
    expect(await real(['bin com espaço']).detect('mkvmerge')).toMatchObject({ found: true, path })
  })

  it('does not run a file without execute permission', async () => {
    await put('bin', 'mkvmerge', '#!/bin/sh\necho "mkvmerge v103.0"\n')
    expect(await real(['bin']).detect('mkvmerge')).toMatchObject({
      found: false,
      reason: 'not-running'
    })
  })

  it('kills a hanging binary on timeout', async () => {
    await script('bin', 'mkvmerge', 'exec sleep 30')
    expect(await real(['bin'], 200).detect('mkvmerge')).toMatchObject({
      found: false,
      reason: 'not-running'
    })
  })
})
