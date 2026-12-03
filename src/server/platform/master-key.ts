import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from 'node:crypto'
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { SafeStorageLike } from '../../main/settings/secret-vault'

/** Docker secret read when neither env var is set. */
export const DEFAULT_MASTER_KEY_FILE = '/run/secrets/bakasub_master_key'
/**
 * Volume the container image declares for the generated key. Kept apart from `/data` on
 * purpose: a key stored next to the database would protect nothing.
 */
export const DEFAULT_CONFIG_DIR = '/config'
export const GENERATED_MASTER_KEY_FILE = join(DEFAULT_CONFIG_DIR, 'master_key')
const MIN_LENGTH = 16

export interface MasterKeySource {
  key: string
  /** `generated` = written to `/config/master_key` on this boot. */
  from: 'env' | 'file' | 'generated'
  /** File the key came from or was written to. */
  file?: string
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
 * The secret that protects the vault: `BAKASUB_MASTER_KEY`, else the file in
 * `BAKASUB_MASTER_KEY_FILE`, else the Docker secret `bakasub_master_key`, else
 * `/config/master_key`. `null` = none set.
 */
export function resolveMasterKey(
  env: NodeJS.ProcessEnv,
  fs: Pick<MasterKeyFs, 'exists' | 'read'> = nodeFs
): MasterKeySource | null {
  const check = (key: string, origin: string): string => {
    if (key.length < MIN_LENGTH)
      throw new Error(`${origin}: a chave mestra precisa de pelo menos ${MIN_LENGTH} caracteres.`)
    return key
  }
  const direct = env['BAKASUB_MASTER_KEY']?.trim()
  if (direct) return { key: check(direct, 'BAKASUB_MASTER_KEY'), from: 'env' }

  const explicit = env['BAKASUB_MASTER_KEY_FILE']?.trim()
  const file =
    explicit ||
    [DEFAULT_MASTER_KEY_FILE, GENERATED_MASTER_KEY_FILE].find((p) => fs.exists(p)) ||
    null
  if (!file) return null
  let text: string
  try {
    text = fs.read(file)
  } catch (err) {
    throw new Error(`não foi possível ler a chave mestra em ${file}`, { cause: err })
  }
  return { key: check(text.trim(), file), from: 'file', file }
}

/**
 * `resolveMasterKey`, and when nothing is set but the `/config` volume is mounted, generates a
 * random key there (mode 600) so the vault is encrypted without any configuration. `null` only
 * outside the container (no `/config`): the vault then falls back to protection `none`.
 */
export function ensureMasterKey(
  env: NodeJS.ProcessEnv,
  fs: MasterKeyFs = nodeFs
): MasterKeySource | null {
  const found = resolveMasterKey(env, fs)
  if (found || !fs.isDir(DEFAULT_CONFIG_DIR)) return found
  const key = randomBytes(32).toString('base64url')
  try {
    fs.create(GENERATED_MASTER_KEY_FILE, `${key}\n`)
  } catch (err) {
    throw new Error(`não foi possível criar a chave mestra em ${GENERATED_MASTER_KEY_FILE}`, {
      cause: err
    })
  }
  return { key, from: 'generated', file: GENERATED_MASTER_KEY_FILE }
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
