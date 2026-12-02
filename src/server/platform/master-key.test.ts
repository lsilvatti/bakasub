import { describe, expect, it } from 'vitest'
import { SecretsRepository } from '../../main/database/repositories/secrets.repository'
import { openTestDatabase } from '../../main/database/test-db'
import { SecretVault } from '../../main/settings/secret-vault'
import { DEFAULT_MASTER_KEY_FILE, MasterKeyStorage, resolveMasterKey } from './master-key'

const KEY = 'a-long-enough-master-key'
const noFiles = {
  exists: () => false,
  read: (): string => {
    throw new Error('no file')
  }
}

describe('resolveMasterKey', () => {
  it('prefers the env var, then the file it names, then the Docker secret', () => {
    const files = new Map([
      ['/secrets/key', `${KEY}-file\n`],
      [DEFAULT_MASTER_KEY_FILE, `${KEY}-docker`]
    ])
    const fs = { exists: (p: string) => files.has(p), read: (p: string) => files.get(p)! }
    expect(
      resolveMasterKey({ BAKASUB_MASTER_KEY: KEY, BAKASUB_MASTER_KEY_FILE: '/secrets/key' }, fs)
    ).toEqual({ key: KEY, from: 'env' })
    expect(resolveMasterKey({ BAKASUB_MASTER_KEY_FILE: '/secrets/key' }, fs)).toEqual({
      key: `${KEY}-file`,
      from: 'file'
    })
    expect(resolveMasterKey({}, fs)).toEqual({ key: `${KEY}-docker`, from: 'file' })
  })

  it('returns null when nothing is set (vault protection "none")', () => {
    expect(resolveMasterKey({}, noFiles)).toBeNull()
    expect(resolveMasterKey({ BAKASUB_MASTER_KEY: '   ' }, noFiles)).toBeNull()
  })

  it('rejects a short key and an unreadable file', () => {
    expect(() => resolveMasterKey({ BAKASUB_MASTER_KEY: 'short' }, noFiles)).toThrow(/16/)
    expect(() => resolveMasterKey({ BAKASUB_MASTER_KEY_FILE: '/missing' }, noFiles)).toThrow(
      /\/missing/
    )
  })
})

describe('MasterKeyStorage', () => {
  it('round-trips and does not decrypt under another key', () => {
    const a = new MasterKeyStorage(KEY)
    const sealed = a.encryptString('vault key')
    expect(sealed.toString('utf8')).not.toContain('vault key')
    expect(new MasterKeyStorage(KEY).decryptString(sealed)).toBe('vault key')
    expect(() => new MasterKeyStorage(`${KEY}!`).decryptString(sealed)).toThrow()
  })

  it('keys the vault: same key reopens it, another key resets its secrets', async () => {
    const { db } = await openTestDatabase()
    const repo = new SecretsRepository(db)
    const first = await SecretVault.open(repo, new MasterKeyStorage(KEY))
    expect(first.protection).toBe('os')
    await first.set('openrouter.apiKey', 'sk-or-secret')

    const again = await SecretVault.open(repo, new MasterKeyStorage(KEY))
    expect(await again.get('openrouter.apiKey')).toBe('sk-or-secret')

    const other = await SecretVault.open(repo, new MasterKeyStorage(`${KEY}-rotated`))
    expect(other.recovered).toBe(true)
    expect(await other.get('openrouter.apiKey')).toBeNull()
  })

  it('promotes a vault created without a key once one is set', async () => {
    const { db } = await openTestDatabase()
    const repo = new SecretsRepository(db)
    const raw = await SecretVault.open(repo, null)
    expect(raw.protection).toBe('none')
    await raw.set('tmdb.credential', 'tmdb-token-123')
    const keyed = await SecretVault.open(repo, new MasterKeyStorage(KEY))
    expect(keyed.protection).toBe('os')
    expect(await keyed.get('tmdb.credential')).toBe('tmdb-token-123')
  })
})
