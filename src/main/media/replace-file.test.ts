import { describe, expect, it, vi } from 'vitest'
import { replaceFile } from './replace-file'

const fail = (code: string): Error => Object.assign(new Error(code), { code })

describe('replaceFile', () => {
  it('retries a locked file on Windows, then succeeds', async () => {
    const rename = vi
      .fn()
      .mockRejectedValueOnce(fail('EPERM'))
      .mockRejectedValueOnce(fail('EBUSY'))
      .mockResolvedValueOnce(undefined)
    const wait = vi.fn(async () => undefined)
    await replaceFile('/a', '/b', { platform: 'win32', delays: [1, 2, 3], wait, rename })
    expect(rename).toHaveBeenCalledTimes(3)
    expect(wait.mock.calls).toEqual([[1], [2]])
  })

  it('a file that stays locked becomes FILE_IN_USE', async () => {
    const rename = vi.fn().mockRejectedValue(fail('EBUSY'))
    await expect(
      replaceFile('/a', '/b', {
        platform: 'win32',
        delays: [1],
        wait: async () => undefined,
        rename
      })
    ).rejects.toMatchObject({ code: 'FILE_IN_USE' })
    expect(rename).toHaveBeenCalledTimes(2)
  })

  it('outside Windows a permission error is not retried: OUTPUT_NOT_WRITABLE', async () => {
    const rename = vi.fn().mockRejectedValue(fail('EACCES'))
    await expect(
      replaceFile('/a', '/b', {
        platform: 'linux',
        delays: [1],
        wait: async () => undefined,
        rename
      })
    ).rejects.toMatchObject({ code: 'OUTPUT_NOT_WRITABLE' })
    expect(rename).toHaveBeenCalledTimes(1)
  })

  it('other errors pass through', async () => {
    const rename = vi.fn().mockRejectedValue(fail('ENOENT'))
    await expect(replaceFile('/a', '/b', { platform: 'win32', rename })).rejects.toMatchObject({
      code: 'ENOENT'
    })
  })
})
