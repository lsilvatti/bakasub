import { existsSync, readdirSync, rmSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { noSidecarBinDir, wantsNoSidecar } from './no-sidecar'

describe('--no-sidecar', () => {
  it('only in development, only with the flag', () => {
    expect(wantsNoSidecar(['electron', '.', '--no-sidecar'], false)).toBe(true)
    expect(wantsNoSidecar(['electron', '.', '--no-sidecar'], true)).toBe(false)
    expect(wantsNoSidecar(['electron', '.'], false)).toBe(false)
  })

  it('gives a new empty folder on every call', () => {
    const a = noSidecarBinDir()
    const b = noSidecarBinDir()
    try {
      expect(a).not.toBe(b)
      expect(existsSync(a) && readdirSync(a)).toEqual([])
    } finally {
      rmSync(a, { recursive: true, force: true })
      rmSync(b, { recursive: true, force: true })
    }
  })
})
