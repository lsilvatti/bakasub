import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SafeStorageLike } from '../../main/settings/secret-vault'

/** File name of the master key inside the config folder (`/config/master_key`). */
export const MASTER_KEY_FILE = 'master_key'
const MIN_LENGTH = 16

export interface MasterKeySource {
  key: string
  /** `generated` = written on this boot. */
  from: 'file' | 'generated'
  file: string
}

export interface MasterKeyFs {
  exists(p: string): boolean
  read(p: string): string
  isDir(p: string): boolean
  /** Creates the file with mode 600; fails if it already exists. */
  create(p: string, text: string): void
}

const nodeFs: MasterKeyFs = {
  exists: existsSync,
  read: (p) => readFileSync(p, 'utf8'),
  isDir: (p) => {
    try {
      return statSync(p).isDirectory()
    } catch {
      return false
    }
  },
  create: (p, text) => writeFileSync(p, text, { encoding: 'utf8', mode: 0o600, flag: 'wx' })
}

/**
 * The secret that protects the vault: `<config>/master_key`, generated on first boot (random
 * 32 bytes, mode 600, never overwritten). The config folder is a volume of its own: a key next to
 * the database would protect nothing. `null` only when that folder does not exist (the server
 * run outside the container without `--root`): the vault then falls back to protection `none`.
 */
export function ensureMasterKey(
  configDir: string,
  fs: MasterKeyFs = nodeFs
): MasterKeySource | null {
  const file = join(configDir, MASTER_KEY_FILE)
  if (fs.exists(file)) {
    let text: string
    try {
      text = fs.read(file)
    } catch (err) {
      throw new Error(`não foi possível ler a chave mestra em ${file}`, { cause: err })
    }
    const key = text.trim()
    if (key.length < MIN_LENGTH)
      throw new Error(`${file}: a chave mestra precisa de pelo menos ${MIN_LENGTH} caracteres.`)
    return { key, from: 'file', file }
  }
  if (!fs.isDir(configDir)) return null
  const key = randomBytes(32).toString('base64url')
  try {
    fs.create(file, `${key}\n`)
  } catch (err) {
    throw new Error(`não foi possível criar a chave mestra em ${file}`, { cause: err })
  }
  return { key, from: 'generated', file }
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
