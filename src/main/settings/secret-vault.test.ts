import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { SecretsRepository } from '../database/repositories/secrets.repository'
import { SecretVault, type SafeStorageLike } from './secret-vault'
import { openTestDatabase } from '../database/test-db'

/** Fake safeStorage that "encrypts" by reversing bytes with a prefix to simulate an OS backend. */
function fakeSafe(
  available = true,
  backend = 'gnome_libsecret'
): SafeStorageLike & { broken: boolean } {
  return {
    broken: false,
    isEncryptionAvailable: () => available,
    getSelectedStorageBackend: () => backend,
    encryptString(s) {
      return Buffer.concat([Buffer.from('OS:'), Buffer.from(s, 'utf8').reverse()])
    },
    decryptString(b) {
      if (this.broken) throw new Error('keyring changed')
      return Buffer.from(b.subarray(3)).reverse().toString('utf8')
    }
  }
}

let t: Awaited<ReturnType<typeof openTestDatabase>>
let repo: SecretsRepository
beforeEach(async () => {
  t = await openTestDatabase()
  repo = new SecretsRepository(t.db)
})
afterEach(() => t.close())

describe('SecretVault', () => {
  it('supports set/get/has/delete with OS protection', async () => {
    const v = await SecretVault.open(repo, fakeSafe())
    expect(v.protection).toBe('os')
    expect(await v.has('openrouter.apiKey')).toBe(false)
    await v.set('openrouter.apiKey', 'sk-or-123')
    expect(await v.get('openrouter.apiKey')).toBe('sk-or-123')
    expect(await v.has('openrouter.apiKey')).toBe(true)
    await v.delete('openrouter.apiKey')
    expect(await v.get('openrouter.apiKey')).toBeNull()
  })

  it('never stores the secret or master key in plaintext in the database', async () => {
    const v = await SecretVault.open(repo, fakeSafe())
    await v.set('openrouter.apiKey', 'sk-or-SEGREDO')
    const rows = await t.client.execute('SELECT * FROM secrets')
    expect(JSON.stringify(rows.rows)).not.toContain('SEGREDO')
    const ct = rows.rows[0].ciphertext as ArrayBuffer
    expect(Buffer.from(ct).toString('utf8')).not.toContain('SEGREDO')
  })

  it('reuses the persisted master key on reopen', async () => {
    const safe = fakeSafe()
    await (await SecretVault.open(repo, safe)).set('openrouter.apiKey', 'abc')
    expect(await (await SecretVault.open(repo, safe)).get('openrouter.apiKey')).toBe('abc')
  })

  it('rejects ciphertext copied to another key via AAD', async () => {
    const v = await SecretVault.open(repo, fakeSafe())
    await v.set('outra.chave' as never, 'abc')
    await t.client.execute(
      "INSERT INTO secrets (key, ciphertext, iv, tag, key_version) SELECT 'openrouter.apiKey', ciphertext, iv, tag, key_version FROM secrets WHERE key = 'outra.chave'"
    )
    expect(await v.get('outra.chave' as never)).toBe('abc')
    expect(await v.get('openrouter.apiKey')).toBeNull()
  })

  it('returns null without throwing on tampered ciphertext', async () => {
    const v = await SecretVault.open(repo, fakeSafe())
    await v.set('openrouter.apiKey', 'abc')
    await t.client.execute('UPDATE secrets SET tag = zeroblob(16)')
    expect(await v.get('openrouter.apiKey')).toBeNull()
  })

  it("sets protection to 'none' without safeStorage or with basic_text backend", async () => {
    expect((await SecretVault.open(repo, null)).protection).toBe('none')
    const t2 = await openTestDatabase()
    const v2 = await SecretVault.open(new SecretsRepository(t2.db), fakeSafe(true, 'basic_text'))
    expect(v2.protection).toBe('none')
    await v2.set('openrouter.apiKey', 'x')
    expect(await v2.get('openrouter.apiKey')).toBe('x')
    t2.close()
  })

  it("promotes protection from 'none' to 'os' when OS storage becomes available while preserving secrets", async () => {
    const v = await SecretVault.open(repo, null)
    await v.set('openrouter.apiKey', 'abc')
    const promoted = await SecretVault.open(repo, fakeSafe())
    expect(promoted.protection).toBe('os')
    expect(await promoted.get('openrouter.apiKey')).toBe('abc')
  })

  it('recreates vault and discards secrets when master key is unrecoverable (keyring changed)', async () => {
    const safe = fakeSafe()
    await (await SecretVault.open(repo, safe)).set('openrouter.apiKey', 'abc')
    safe.broken = true
    const v = await SecretVault.open(repo, safe)
    expect(v.recovered).toBe(true)
    expect(await v.get('openrouter.apiKey')).toBeNull()
    safe.broken = false
    await v.set('openrouter.apiKey', 'novo')
    expect(await (await SecretVault.open(repo, safe)).get('openrouter.apiKey')).toBe('novo')
  })
})
