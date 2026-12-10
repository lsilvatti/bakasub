import { join, resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { DEV_USER_DATA_DIR, USER_DATA_ENV, resolveUserDataDir } from './user-data-dir'

const appData = resolve('/home/u/.config')

describe('resolveUserDataDir', () => {
  it('keeps Electron default when packaged without an override', () => {
    expect(resolveUserDataDir({ isPackaged: true, appData, env: {} })).toBeNull()
  })

  it('uses <appData>/bakasub-dev in development', () => {
    expect(resolveUserDataDir({ isPackaged: false, appData, env: {} })).toBe(
      join(appData, DEV_USER_DATA_DIR)
    )
    expect(DEV_USER_DATA_DIR).toBe('bakasub-dev')
  })

  it('prefers env override in both development and packaged modes', () => {
    const dir = resolve('/tmp/bakasub-e2e')
    for (const isPackaged of [true, false])
      expect(resolveUserDataDir({ isPackaged, appData, env: { [USER_DATA_ENV]: dir } })).toBe(dir)
  })

  it('resolves relative env override against cwd', () => {
    const cwd = resolve('/work/repo')
    expect(
      resolveUserDataDir({ isPackaged: false, appData, env: { [USER_DATA_ENV]: ' .data ' }, cwd })
    ).toBe(join(cwd, '.data'))
  })

  it('ignores empty or whitespace-only env overrides', () => {
    for (const value of ['', '   '])
      expect(
        resolveUserDataDir({ isPackaged: false, appData, env: { [USER_DATA_ENV]: value } })
      ).toBe(join(appData, DEV_USER_DATA_DIR))
  })
})
