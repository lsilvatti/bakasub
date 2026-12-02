import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import type { SafeStorageLike } from '../../main/settings/secret-vault'

/** Docker secret read when neither env var is set. */
export const DEFAULT_MASTER_KEY_FILE = '/run/secrets/bakasub_master_key'
const MIN_LENGTH = 16

export interface MasterKeySource {
  key: string
  from: 'env' | 'file'
}

/**
 * The secret that protects the vault: `BAKASUB_MASTER_KEY`, else the file in
 * `BAKASUB_MASTER_KEY_FILE`, else the Docker secret `bakasub_master_key`. `null` = none set:
 * the vault falls back to protection `none` (key stored raw in the database).
 */
export function resolveMasterKey(
  env: NodeJS.ProcessEnv,
  fs: { exists(p: string): boolean; read(p: string): string } = {
    exists: existsSync,
    read: (p) => readFileSync(p, 'utf8')
  }
): MasterKeySource | null {
  const check = (key: string, origin: string): string => {
    if (key.length < MIN_LENGTH)
      throw new Error(`${origin}: a chave mestra precisa de pelo menos ${MIN_LENGTH} caracteres.`)
    return key
  }
  const direct = env['BAKASUB_MASTER_KEY']?.trim()
  if (direct) return { key: check(direct, 'BAKASUB_MASTER_KEY'), from: 'env' }

  const explicit = env['BAKASUB_MASTER_KEY_FILE']?.trim()
  const file = explicit || (fs.exists(DEFAULT_MASTER_KEY_FILE) ? DEFAULT_MASTER_KEY_FILE : null)
  if (!file) return null
  let text: string
  try {
    text = fs.read(file)
  } catch (err) {
    throw new Error(`não foi possível ler a chave mestra em ${file}`, { cause: err })
  }
  return { key: check(text.trim(), file), from: 'file' }
}

/**
 * `SafeStorageLike` backed by the operator's master key instead of the OS keyring: wraps the
 * vault's own random key with AES-256-GCM under a key derived from it with scrypt (so a passphrase is not
 * trivially brute-forced). Without the master key the
 * database alone does not reveal the secrets. A different master key cannot unwrap the stored
 * one: the vault then resets its secrets (`recovered`), as on the desktop after a keyring loss.
 */
export class MasterKeyStorage implements SafeStorageLike {
  private readonly key: Buffer

  constructor(secret: string) {
    // Fixed salt: the derived key must be the same on every boot; the master key is the secret.
    this.key = scryptSync(secret, 'bakasub/vault-master-key/v1', 32)
  }

  isEncryptionAvailable(): boolean {
    return true
  }

  encryptString(plain: string): Buffer {
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', this.key, iv)
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), body])
  }

  decryptString(encrypted: Buffer): string {
    const decipher = createDecipheriv('aes-256-gcm', this.key, encrypted.subarray(0, 12))
    decipher.setAuthTag(encrypted.subarray(12, 28))
    return Buffer.concat([decipher.update(encrypted.subarray(28)), decipher.final()]).toString(
      'utf8'
    )
  }
}
