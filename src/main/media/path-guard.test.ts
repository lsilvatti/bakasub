import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'

type StatFs = typeof import('node:fs/promises').statfs

const statfsMock = vi.hoisted(() =>
  vi.fn((real: StatFs, ...a: Parameters<StatFs>): Promise<unknown> => real(...a))
)
vi.mock('node:fs/promises', async (orig) => {
  const real = await orig<typeof import('node:fs/promises')>()
  return {
    ...real,
    statfs: (...a: Parameters<typeof real.statfs>) => statfsMock(real.statfs, ...a)
  }
})
import { ensureFreeSpace, validateInputFile, validateOutputDir } from './path-guard'

let dir: string
beforeAll(() => {
  dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'bakasub-guard-')))
  writeFileSync(join(dir, 'ep.mkv'), 'x'.repeat(10))
  writeFileSync(join(dir, 'ep.ass'), 'y')
  writeFileSync(join(dir, 'virus.exe'), 'z')
  mkdirSync(join(dir, 'pasta.mkv'))
  symlinkSync(join(dir, 'ep.mkv'), join(dir, 'link.mkv'))
  symlinkSync(join(dir, 'pasta.mkv'), join(dir, 'linkdir.mkv'))
})

const reason = async (p: Promise<unknown>): Promise<unknown> =>
  p.then(
    () => 'ok',
    (e: { code: string; message: string }) => `${e.code}:${e.message}`
  )

describe('validateInputFile', () => {
  it('accepts regular file with allowed extension', async () => {
    expect(await validateInputFile(join(dir, 'ep.mkv'), ['.mkv'])).toEqual({
      path: join(dir, 'ep.mkv'),
      size: 10
    })
  })
  it('resolves symlink to a file', async () => {
    expect((await validateInputFile(join(dir, 'link.mkv'), ['.mkv'])).path).toBe(
      join(dir, 'ep.mkv')
    )
  })
  it.each([
    ['relative path', 'ep.mkv', 'relative'],
    ['non-existent file', '/nao/existe.mkv', 'not-found'],
    ['directory', 'pasta.mkv', 'not-a-file'],
    ['symlink to directory', 'linkdir.mkv', 'not-a-file'],
    ['disallowed extension', 'virus.exe', 'extension'],
    ['extension of another type', 'ep.ass', 'extension']
  ])('%s => INVALID_PATH', async (_label, name, why) => {
    const p = name.startsWith('/') || name === 'ep.mkv' ? name : join(dir, name)
    expect(await reason(validateInputFile(p, ['.mkv']))).toBe(`INVALID_PATH:${why}`)
  })
  it('rejects file above size limit', async () => {
    expect(await reason(validateInputFile(join(dir, 'ep.mkv'), ['.mkv'], 5))).toBe(
      'INVALID_PATH:too-large'
    )
  })
})

describe('validateOutputDir', () => {
  it('accepts writable directory', async () => {
    expect(await validateOutputDir(dir)).toBe(dir)
  })
  it('rejects a file as output directory', async () => {
    expect(await reason(validateOutputDir(join(dir, 'ep.mkv')))).toBe(
      'INVALID_PATH:not-a-directory'
    )
  })
})

describe('ensureFreeSpace', () => {
  it('passes for small requirement and throws DISK_FULL for excessive size', async () => {
    await expect(ensureFreeSpace(dir, 1)).resolves.toBeUndefined()
    await expect(ensureFreeSpace(dir, Number.MAX_SAFE_INTEGER)).rejects.toMatchObject({
      code: 'DISK_FULL'
    })
  })
})

describe('ensureFreeSpace on virtual mounts', () => {
  const fail = (code: string): void => {
    statfsMock.mockImplementationOnce(async () => {
      throw Object.assign(new Error(code), { code })
    })
  }
  for (const code of ['ENOSYS', 'EOPNOTSUPP', 'EINVAL'])
    it(`${code} is indeterminate, not DISK_FULL`, async () => {
      fail(code)
      await expect(ensureFreeSpace(dir, 1e12)).resolves.toBeUndefined()
    })
  it('blocks === 0 is indeterminate', async () => {
    statfsMock.mockImplementationOnce(async () => ({ blocks: 0n, bsize: 4096n, bavail: 0n }))
    await expect(ensureFreeSpace(dir, 1e12)).resolves.toBeUndefined()
  })
  it('real shortage still fails', async () => {
    statfsMock.mockImplementationOnce(async () => ({ blocks: 100n, bsize: 4096n, bavail: 1n }))
    await expect(ensureFreeSpace(dir, 1e6)).rejects.toMatchObject({ code: 'DISK_FULL' })
  })
  it('other errors propagate', async () => {
    fail('EACCES')
    await expect(ensureFreeSpace(dir, 1)).rejects.toMatchObject({ code: 'EACCES' })
  })
})
