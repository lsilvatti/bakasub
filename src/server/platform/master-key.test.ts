import { describe, expect, it } from 'vitest'
import { SecretsRepository } from '../../main/database/repositories/secrets.repository'
import { openTestDatabase } from '../../main/database/test-db'
import { SecretVault } from '../../main/settings/secret-vault'
import {
  DEFAULT_CONFIG_DIR,
  DEFAULT_MASTER_KEY_FILE,
  ensureMasterKey,
  GENERATED_MASTER_KEY_FILE,
  MasterKeyStorage,
  resolveMasterKey,
  type MasterKeyFs
} from './master-key'

const KEY = 'a-long-enough-master-key'
const noFiles = {
  exists: () => false,
  read: (): string => {
    throw new Error('no file')
  }
}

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
      from: 'file',
      file: '/secrets/key'
    })
    expect(resolveMasterKey({}, fs)).toEqual({
      key: `${KEY}-docker`,
      from: 'file',
      file: DEFAULT_MASTER_KEY_FILE
    })
  })

  it('reads /config/master_key after the Docker secret', () => {
    const files = new Map([[GENERATED_MASTER_KEY_FILE, `${KEY}-config\n`]])
    expect(resolveMasterKey({}, memoryFs(files))).toEqual({
      key: `${KEY}-config`,
      from: 'file',
      file: GENERATED_MASTER_KEY_FILE
    })
    files.set(DEFAULT_MASTER_KEY_FILE, `${KEY}-docker`)
    expect(resolveMasterKey({}, memoryFs(files))?.key).toBe(`${KEY}-docker`)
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

describe('ensureMasterKey', () => {
  it('generates a key in /config once, then reads it back', () => {
    const files = new Map<string, string>()
    const fs = memoryFs(files, [DEFAULT_CONFIG_DIR])
    const first = ensureMasterKey({}, fs)
    expect(first).toMatchObject({ from: 'generated', file: GENERATED_MASTER_KEY_FILE })
    expect(first!.key.length).toBeGreaterThanOrEqual(32)
    expect(files.get(GENERATED_MASTER_KEY_FILE)?.trim()).toBe(first!.key)

    expect(ensureMasterKey({}, fs)).toEqual({
      key: first!.key,
      from: 'file',
      file: GENERATED_MASTER_KEY_FILE
    })
  })

  it('does not generate when a key is set or /config is not mounted', () => {
    const files = new Map<string, string>()
    expect(
      ensureMasterKey({ BAKASUB_MASTER_KEY: KEY }, memoryFs(files, [DEFAULT_CONFIG_DIR]))
    ).toEqual({ key: KEY, from: 'env' })
    expect(ensureMasterKey({}, memoryFs(files))).toBeNull()
    expect(files.size).toBe(0)
  })

  it('fails the boot when /config is not writable', () => {
    const fs = memoryFs(new Map(), [DEFAULT_CONFIG_DIR])
    fs.create = () => {
      throw new Error('EACCES')
    }
    expect(() => ensureMasterKey({}, fs)).toThrow(/\/config\/master_key/)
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
