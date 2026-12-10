import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import type { SecretsRepository } from '../database/repositories/secrets.repository'

/** Subset of Electron's `safeStorage`, injected to keep the vault decoupled from `electron`. */
export interface SafeStorageLike {
  isEncryptionAvailable(): boolean
  encryptString(plain: string): Buffer
  decryptString(encrypted: Buffer): string
  /** Linux only. `basic_text` indicates obfuscation without a real OS keyring. */
  getSelectedStorageBackend?(): string
}

export type SecretKey =
  | 'openrouter.apiKey'
  | 'tmdb.credential'
  | 'opensubtitles.apiKey'
  | 'opensubtitles.login'
  | 'server.apiKey'
  | 'integrations.jellyfin.apiKey'
  | 'integrations.bazarr.apiKey'
  | 'integrations.sonarr.apiKey'
  | 'integrations.radarr.apiKey'

/** `os`: master key wrapped by the OS keyring. `none`: stored raw in SQLite. */
export type VaultProtection = 'os' | 'none'

const KEY_VERSION = 1
const ALGO = 'aes-256-gcm'

function osAvailable(safe: SafeStorageLike | null): safe is SafeStorageLike {
  if (!safe?.isEncryptionAvailable()) return false
  return safe.getSelectedStorageBackend?.() !== 'basic_text'
}

/**
 * Envelope encryption: a random 32-byte master key encrypts each secret with AES-256-GCM
 * (unique IV per record; secret key name as AAD to prevent cross-row ciphertext swapping).
 * The master key lives in `vault_keys`, wrapped by `safeStorage` when an OS keyring is available.
 */
export class SecretVault {
  private constructor(
    private readonly repo: SecretsRepository,
    private readonly master: Buffer,
    readonly protection: VaultProtection,
    /** `true` when the previous master key could not be unwrapped and the vault was recreated. */
    readonly recovered: boolean
  ) {}

  static async open(repo: SecretsRepository, safe: SafeStorageLike | null): Promise<SecretVault> {
    const os = osAvailable(safe)
    const stored = await repo.latestKey()

    if (stored) {
      const master = unwrap(stored.wrapped, stored.protection, safe)
      if (master) {
        // Upgrade raw master key to OS-wrapped storage once a keyring becomes available.
        if (stored.protection === 'none' && os) {
          await repo.putKey({ ...stored, wrapped: wrap(master, safe), protection: 'os' })
          return new SecretVault(repo, master, 'os', false)
        }
        return new SecretVault(repo, master, stored.protection, false)
      }
      // Keyring changed or lost; existing secrets are unrecoverable, so reset the vault.
      await repo.reset()
    }

    const master = randomBytes(32)
    const protection: VaultProtection = os ? 'os' : 'none'
    await repo.putKey({
      version: KEY_VERSION,
      wrapped: os ? wrap(master, safe) : master,
      protection
    })
    return new SecretVault(repo, master, protection, stored !== null)
  }

  async set(key: SecretKey, value: string): Promise<void> {
    const iv = randomBytes(12)
    const cipher = createCipheriv(ALGO, this.master, iv)
    cipher.setAAD(Buffer.from(key, 'utf8'))
    const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
    await this.repo.put(key, { ciphertext, iv, tag: cipher.getAuthTag(), keyVersion: KEY_VERSION })
  }

  /** Returns `null` if missing or authentication fails (tampered/moved); never throws on content errors. */
  async get(key: SecretKey): Promise<string | null> {
    const row = await this.repo.get(key)
    if (!row) return null
    try {
      const decipher = createDecipheriv(ALGO, this.master, row.iv)
      decipher.setAAD(Buffer.from(key, 'utf8'))
      decipher.setAuthTag(row.tag)
      return Buffer.concat([decipher.update(row.ciphertext), decipher.final()]).toString('utf8')
    } catch {
      return null
    }
  }

  async has(key: SecretKey): Promise<boolean> {
    return (await this.get(key)) !== null
  }

  delete(key: SecretKey): Promise<void> {
    return this.repo.delete(key)
  }
}

function wrap(master: Buffer, safe: SafeStorageLike | null): Buffer {
  return safe!.encryptString(master.toString('base64'))
}

function unwrap(
  wrapped: Buffer,
  protection: VaultProtection,
  safe: SafeStorageLike | null
): Buffer | null {
  if (protection === 'none') return wrapped.length === 32 ? Buffer.from(wrapped) : null
  if (!safe?.isEncryptionAvailable()) return null
  try {
    const key = Buffer.from(safe.decryptString(Buffer.from(wrapped)), 'base64')
    return key.length === 32 ? key : null
  } catch {
    return null
  }
}
