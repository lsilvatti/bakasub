import { describe, expect, it } from 'vitest'
import { SecretsRepository } from '../../main/database/repositories/secrets.repository'
import { openTestDatabase } from '../../main/database/test-db'
import { SecretVault } from '../../main/settings/secret-vault'
import { ensureMasterKey, MasterKeyStorage, type MasterKeyFs } from './master-key'

const KEY = 'a-long-enough-master-key'
/** In-memory files; `dirs` lists the folders that exist. */
function memoryFs(files: Map<string, string>, dirs: string[] = []): MasterKeyFs {
  return {
    exists: (p) => files.has(p),
    read: (p) => {
      const v = files.get(p)
      if (v === undefined) throw new Error('no file')
      return v
    },
    isDir: (p) => dirs.includes(p),
    create: (p, text) => {
      if (files.has(p)) throw new Error('EEXIST')
      files.set(p, text)
    }
  }
}

const CONFIG = '/config'
const FILE = '/config/master_key'

describe('ensureMasterKey', () => {
  it('generates a key in the config folder once, then reads it back', () => {
    const files = new Map<string, string>()
    const fs = memoryFs(files, [CONFIG])
    const first = ensureMasterKey(CONFIG, fs)
    expect(first).toMatchObject({ from: 'generated', file: FILE })
    expect(first!.key.length).toBeGreaterThanOrEqual(32)
    expect(files.get(FILE)?.trim()).toBe(first!.key)
    expect(ensureMasterKey(CONFIG, fs)).toEqual({ key: first!.key, from: 'file', file: FILE })
  })

  it('reads a key the person put there, and rejects a short one', () => {
    expect(ensureMasterKey(CONFIG, memoryFs(new Map([[FILE, `${KEY}\n`]]), [CONFIG]))).toEqual({
      key: KEY,
      from: 'file',
      file: FILE
    })
    expect(() => ensureMasterKey(CONFIG, memoryFs(new Map([[FILE, 'short']]), [CONFIG]))).toThrow(
      /16/
    )
  })

  it('returns null without the config folder (vault protection "none")', () => {
    const files = new Map<string, string>()
    expect(ensureMasterKey(CONFIG, memoryFs(files))).toBeNull()
    expect(files.size).toBe(0)
  })

  it('fails the boot when the config folder is not writable', () => {
    const fs = memoryFs(new Map(), [CONFIG])
    fs.create = () => {
      throw new Error('EACCES')
    }
    expect(() => ensureMasterKey(CONFIG, fs)).toThrow(/\/config\/master_key/)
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
