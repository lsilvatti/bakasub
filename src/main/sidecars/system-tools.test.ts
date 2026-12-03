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

describe('versões das ferramentas', () => {
  it.each([
    ['mkvmerge', "mkvmerge v103.0 ('The Darkness') 64-bit", '103.0'],
    ['mkvextract', "mkvextract v104.0.1 ('x') 64-bit", '104.0.1'],
    ['ffmpeg', 'ffmpeg version 9.0.2-essentials_build-www.gyan.dev Copyright', '9.0.2'],
    ['ffmpeg', 'ffmpeg version n9.1 Copyright', '9.1'],
    ['ffmpeg', 'ffmpeg version 6.1.1-3ubuntu5 Copyright', '6.1.1']
  ])('lê a versão do %s: %s', (tool, output, version) => {
    expect(parseToolVersion(tool, output)).toBe(version)
  })

  it.each([
    ['ffmpeg', 'ffmpeg version N-118000-gabc123 Copyright'],
    ['ffmpeg', 'ffmpeg version 2026-01-01-git-1234-full_build Copyright'],
    ['mkvmerge', "mkvextract v103.0 ('x')"],
    ['mkvmerge', 'command not found'],
    ['seconv', 'seconv 1.0']
  ])('não inventa versão para %s: %s', (tool, output) => {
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
  ])('%s atende o mínimo %s: %s', (version, minimum, expected) => {
    expect(meetsMinimum(version, minimum)).toBe(expected)
  })
})

describe.each(platforms)('findOnPath (%s)', (platform) => {
  const file = platform === 'win32' ? 'mkvmerge.exe' : 'mkvmerge'
  const sep = platform === 'win32' ? ';' : ':'

  it('devolve caminhos absolutos na ordem do PATH', async () => {
    const a = await put('a', file, 'x')
    const b = await put('b', file, 'x')
    const env = { PATH: [join(root, 'vazio'), join(root, 'a'), join(root, 'b')].join(sep) }
    expect(await findOnPath('mkvmerge', { platform, env })).toEqual([a, b])
  })

  it('ignora entradas vazias ou relativas e diretórios com o nome da ferramenta', async () => {
    await mkdir(join(root, 'dir', file), { recursive: true })
    const env = { PATH: ['', '.', 'rel/bin', join(root, 'dir')].join(sep) }
    expect(await findOnPath('mkvmerge', { platform, env })).toEqual([])
  })

  it('sem PATH não encontra nada', async () => {
    expect(await findOnPath('mkvmerge', { platform, env: {} })).toEqual([])
  })
})

describe('findOnPath no Windows', () => {
  it('lê `Path` e `PathExt` sem diferenciar maiúsculas, tira aspas e respeita a ordem', async () => {
    const cmd = await put('Program Files', 'mkvmerge.cmd', 'x')
    const exe = await put('Program Files', 'mkvmerge.exe', 'x')
    const env = { Path: `"${join(root, 'Program Files')}"`, PathExt: '.CMD;.EXE' }
    expect(await findOnPath('mkvmerge', { platform: 'win32', env })).toEqual([cmd, exe])
  })

  it('sem PATHEXT usa o padrão do Windows e nunca o arquivo sem extensão', async () => {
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
  ])('aceita %s válida, sondando com %s e tempo limite', async (name, flag, version) => {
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

  it('--no-sidecar: ignora a ferramenta válida do PATH sem executá-la', async () => {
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

  it('recusa versão abaixo da mínima, informando qual achou', async () => {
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
    'recusa binário que não executa ou não diz a versão: %s',
    async (content) => {
      const path = await put('bin', file('mkvmerge'), content)
      expect(await detector(['bin']).detect('mkvmerge')).toMatchObject({
        found: false,
        reason: 'not-running',
        path
      })
    }
  )

  it('segue para o próximo do PATH quando o primeiro não serve', async () => {
    await put('velho', file('mkvmerge'), banner('mkvmerge', '90.0'))
    const good = await put('novo', file('mkvmerge'), banner('mkvmerge', '103.0'))
    expect(await detector(['velho', 'novo']).detect('mkvmerge')).toMatchObject({
      found: true,
      path: good
    })
  })

  it('ausente: not-found; ferramenta desconhecida nunca vem do sistema', async () => {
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

  it('reaproveita a sonda até o arquivo mudar ou alguém pedir sonda nova', async () => {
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

  it('não guarda a falha: a ferramenta instalada depois é encontrada', async () => {
    const d = detector(['bin'])
    expect(await d.detect('mkvmerge')).toMatchObject({ found: false })
    await put('bin', file('mkvmerge'), banner('mkvmerge', '103.0'))
    expect(await d.detect('mkvmerge')).toMatchObject({ found: true })
  })
})

describe('instalação padrão do MKVToolNix no Windows', () => {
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

  it.each(['mkvmerge', 'mkvextract'])('acha %s fora do PATH', async (name) => {
    const path = await installed(name)
    const env = { PATH: join(root, 'bin'), programfiles: programFiles() }
    expect(await detector('win32', env).detect(name)).toMatchObject({ found: true, path })
  })

  it('o PATH vem antes, mas um do PATH que não serve não esconde a instalação', async () => {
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

  it('vale a mesma versão mínima', async () => {
    const path = await installed('mkvmerge', '102.0')
    const env = { ProgramFiles: programFiles() }
    expect(await detector('win32', env).detect('mkvmerge')).toMatchObject({
      found: false,
      reason: 'too-old',
      path
    })
  })

  it('não procura ffmpeg ali, nem usa a pasta fora do Windows ou sem ProgramFiles', async () => {
    await installed('ffmpeg', '9.0.2')
    await installed('mkvmerge')
    const env = { ProgramFiles: programFiles() }
    expect(await detector('win32', env).detect('ffmpeg')).toMatchObject({ found: false })
    expect(await detector('linux', env).detect('mkvmerge')).toMatchObject({ found: false })
    expect(await detector('win32', {}).detect('mkvmerge')).toMatchObject({ found: false })
    expect(fakeRunner.run).not.toHaveBeenCalled()
  })
})

describe('ambiente das ferramentas do sistema', () => {
  it.runIf(process.platform !== 'win32')(
    'no Linux tira do LD_LIBRARY_PATH as bibliotecas da AppImage do app',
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

describe.runIf(process.platform !== 'win32')('com processos reais', () => {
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

  it('executa o binário sem shell e lê a versão', async () => {
    const path = await script('bin com espaço', 'mkvmerge', `echo "mkvmerge v103.0 ('x') 64-bit"`)
    expect(await real(['bin com espaço']).detect('mkvmerge')).toMatchObject({ found: true, path })
  })

  it('arquivo sem permissão de execução não roda', async () => {
    await put('bin', 'mkvmerge', '#!/bin/sh\necho "mkvmerge v103.0"\n')
    expect(await real(['bin']).detect('mkvmerge')).toMatchObject({
      found: false,
      reason: 'not-running'
    })
  })

  it('binário que trava é derrubado pelo tempo limite', async () => {
    await script('bin', 'mkvmerge', 'exec sleep 30')
    expect(await real(['bin'], 200).detect('mkvmerge')).toMatchObject({
      found: false,
      reason: 'not-running'
    })
  })
})
