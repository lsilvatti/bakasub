import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { AuthConfigError, AuthConfigStore } from './auth-config'
import { hashPassword, verifyPassword } from './password-hash'

let dir: string
let file: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'bakasub-auth-'))
  file = join(dir, 'config', 'auth.json')
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

describe('password hash', () => {
  it('verifies the right password only and never throws on a broken hash', async () => {
    const hash = await hashPassword('correct horse')
    expect(hash).toMatch(/^scrypt\$32768\$8\$1\$/)
    expect(await verifyPassword('correct horse', hash)).toBe(true)
    expect(await verifyPassword('wrong horse', hash)).toBe(false)
    expect(await hashPassword('correct horse')).not.toBe(hash)
    for (const broken of ['', 'scrypt$x$8$1$aa$bb', 'bcrypt$1$2$3$4$5', 'scrypt$1024$8$1$$'])
      expect(await verifyPassword('correct horse', broken)).toBe(false)
  })
})

describe('AuthConfigStore', () => {
  it('creates the file with a secret, mode 600, not configured', async () => {
    const { store, created } = await AuthConfigStore.open(file)
    expect(created).toBe(true)
    expect(store.settings()).toBeNull()
    expect(store.sessionSecret.length).toBeGreaterThanOrEqual(43)
    if (process.platform !== 'win32') expect(statSync(file).mode & 0o777).toBe(0o600)
    const again = await AuthConfigStore.open(file)
    expect(again.created).toBe(false)
    expect(again.store.sessionSecret).toBe(store.sessionSecret)
  })

  it('saves the user with a hashed password and reads it back after a restart', async () => {
    const { store } = await AuthConfigStore.open(file)
    const stamp = store.credentialStamp()
    await store.update({
      method: 'forms',
      required: 'enabled',
      username: ' admin ',
      password: 'password123'
    })
    expect(readFileSync(file, 'utf8')).not.toContain('password123')
    expect(store.credentialStamp()).not.toBe(stamp)

    const { store: reopened } = await AuthConfigStore.open(file)
    expect(reopened.settings()).toEqual({ method: 'forms', required: 'enabled', username: 'admin' })
    expect(await reopened.verify('admin', 'password123')).toBe(true)
    expect(await reopened.verify('admin', 'password124')).toBe(false)
    expect(await reopened.verify('root', 'password123')).toBe(false)
  })

  it('saves "sign out everywhere" and reads files written before it', async () => {
    const { store } = await AuthConfigStore.open(file)
    expect(store.sessionsNotBefore()).toBe(0)
    const legacy = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>
    delete legacy.sessionsNotBefore
    writeFileSync(file, JSON.stringify(legacy))
    const { store: old } = await AuthConfigStore.open(file)
    expect(old.sessionsNotBefore()).toBe(0)

    await old.signOutEverywhere(1_700_000_000_000)
    // Never moves back: a clock that went backwards must not revive older sessions.
    await old.signOutEverywhere(1_600_000_000_000)
    const { store: reopened } = await AuthConfigStore.open(file)
    expect(reopened.sessionsNotBefore()).toBe(1_700_000_000_000)
    expect(reopened.sessionSecret).toBe(store.sessionSecret)
  })

  it('keeps the password when only the method changes, and drops it with a new user', async () => {
    const { store } = await AuthConfigStore.open(file)
    await store.update({
      method: 'forms',
      required: 'enabled',
      username: 'admin',
      password: 'password123'
    })
    await store.update({
      method: 'forms',
      required: 'disabledForLocalAddresses',
      username: 'admin'
    })
    expect(await store.verify('admin', 'password123')).toBe(true)

    await expect(
      store.update({ method: 'forms', required: 'enabled', username: 'other' })
    ).rejects.toBeInstanceOf(AuthConfigError)
    // A refused change leaves the saved settings as they were.
    expect(store.settings()?.username).toBe('admin')
    expect(await store.verify('admin', 'password123')).toBe(true)

    await store.update({ method: 'none', required: 'enabled' })
    expect(store.settings()?.method).toBe('none')
    expect(await store.verify('admin', 'password123')).toBe(true)
  })

  it('stops on a broken file instead of opening access', async () => {
    await AuthConfigStore.open(file)
    writeFileSync(file, '{ "version": 1, ')
    await expect(AuthConfigStore.open(file)).rejects.toThrow(/apague-o/)
    writeFileSync(
      file,
      JSON.stringify({
        version: 1,
        sessionSecret: 's'.repeat(43),
        method: 'forms',
        required: 'enabled',
        username: 'admin',
        passwordHash: null
      })
    )
    await expect(AuthConfigStore.open(file)).rejects.toThrow(/passwordHash/)
  })
})
