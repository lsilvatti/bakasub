import { createHash, randomBytes } from 'node:crypto'
import { chmod, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname } from 'node:path'
import { z } from 'zod'
import type { AuthMethod, AuthRequired, AuthSettings } from '../../shared/web-api'
import { hashPassword, verifyPassword } from './password-hash'
import { timingSafeEqualText } from './secret-compare'

/** File name inside the config directory (`/config` in the container, next to `master_key`). */
export const AUTH_CONFIG_FILE = 'auth.json'

const fileSchema = z.object({
  version: z.literal(1),
  /** Signs the session cookies: sessions survive a restart, and replacing it signs everyone out. */
  sessionSecret: z.string().min(32),
  /** `null` until someone finishes the setup screen. */
  method: z.enum(['none', 'forms']).nullable(),
  required: z.enum(['enabled', 'disabledForLocalAddresses']),
  username: z.string().min(1).nullable(),
  passwordHash: z.string().min(1).nullable(),
  /** Epoch ms of the last "sign out everywhere": session cookies issued before it are refused. */
  sessionsNotBefore: z.number().int().nonnegative().default(0)
})
type AuthFile = z.infer<typeof fileSchema>

export interface AuthUpdate {
  method: AuthMethod
  required: AuthRequired
  /** Required for `forms`; kept as is when omitted for `none`. */
  username?: string
  /** Required for `forms` when no password is saved yet; omitted = keep the saved one. */
  password?: string
}

/** Compared against when the username is wrong, so both failures cost the same time. */
let dummyHash: Promise<string> | null = null
const dummy = (): Promise<string> => (dummyHash ??= hashPassword(randomBytes(16).toString('hex')))

/**
 * The web access settings: one file the operator can read and edit
 * (`/config/auth.json`, mode 600) with the method, the user, the scrypt hash of the password and
 * the secret that signs session cookies. Deleting the file resets access to the setup screen and
 * signs everyone out; setting `"method": "none"` in it opens the UI without a login.
 */
export class AuthConfigStore {
  private constructor(
    readonly file: string,
    private data: AuthFile
  ) {}

  /** Reads the file, or creates it (secret only, not configured). A broken file stops the boot. */
  static async open(file: string): Promise<{ store: AuthConfigStore; created: boolean }> {
    let text: string | null = null
    try {
      text = await readFile(file, 'utf8')
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT')
        throw new Error(`não foi possível ler ${file}`, { cause: err })
    }
    if (text === null) {
      const store = new AuthConfigStore(file, {
        version: 1,
        sessionSecret: randomBytes(32).toString('base64url'),
        method: null,
        required: 'enabled',
        username: null,
        passwordHash: null,
        sessionsNotBefore: 0
      })
      await store.write()
      return { store, created: true }
    }
    let parsed: AuthFile
    try {
      parsed = fileSchema.parse(JSON.parse(text))
    } catch (err) {
      throw new Error(
        `${file} está inválido. Corrija o arquivo ou apague-o para configurar o acesso de novo.`,
        { cause: err }
      )
    }
    if (parsed.method === 'forms' && (!parsed.username || !parsed.passwordHash))
      throw new Error(
        `${file}: o método "forms" precisa de "username" e "passwordHash". Apague o arquivo para configurar o acesso de novo.`
      )
    return { store: new AuthConfigStore(file, parsed), created: false }
  }

  /** `null` until the setup screen is done. */
  settings(): AuthSettings | null {
    const { method, required, username } = this.data
    return method ? { method, required, username } : null
  }

  get sessionSecret(): string {
    return this.data.sessionSecret
  }

  /** Epoch ms: session cookies issued before it are refused (`0` = none). */
  sessionsNotBefore(): number {
    return this.data.sessionsNotBefore
  }

  /** Refuses every session cookie issued before `at` (epoch ms), across restarts. */
  async signOutEverywhere(at: number): Promise<void> {
    await this.commit({
      ...this.data,
      sessionsNotBefore: Math.max(at, this.data.sessionsNotBefore)
    })
  }

  /**
   * Changes whenever the method, the user or the password changes: it is part of every session
   * signature, so those changes sign out every browser.
   */
  credentialStamp(): string {
    const { method, username, passwordHash } = this.data
    return createHash('sha256')
      .update(`${method ?? ''}\n${username ?? ''}\n${passwordHash ?? ''}`)
      .digest('base64url')
  }

  async update(u: AuthUpdate): Promise<void> {
    const next: AuthFile = { ...this.data, method: u.method, required: u.required }
    if (u.username !== undefined) {
      const username = u.username.trim()
      if (username !== this.data.username) {
        next.username = username
        // A new user never inherits the previous user's password.
        next.passwordHash = null
      }
    }
    if (u.password) next.passwordHash = await hashPassword(u.password)
    if (next.method === 'forms' && (!next.username || !next.passwordHash))
      throw new AuthConfigError('A user name and a password are required')
    await this.commit(next)
  }

  /** Swaps the data and writes it; a failed write keeps the previous data. */
  private async commit(next: AuthFile): Promise<void> {
    const previous = this.data
    this.data = next
    try {
      await this.write()
    } catch (err) {
      this.data = previous
      throw err
    }
  }

  /** Username and password of the `forms` method. */
  async verify(username: string, password: string): Promise<boolean> {
    const { username: stored, passwordHash } = this.data
    const sameUser = stored !== null && timingSafeEqualText(username.trim(), stored)
    const ok = await verifyPassword(
      password,
      sameUser && passwordHash ? passwordHash : await dummy()
    )
    return sameUser && passwordHash !== null && ok
  }

  /** Temp file + rename: a crash mid-write never leaves a half file that would stop the boot. */
  private async write(): Promise<void> {
    await mkdir(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    await writeFile(tmp, `${JSON.stringify(this.data, null, 2)}\n`, {
      encoding: 'utf8',
      mode: 0o600
    })
    // `mode` only applies when the file is created; a leftover temp file keeps its old mode.
    await chmod(tmp, 0o600)
    await rename(tmp, this.file)
  }
}

/** Invalid combination asked by the client (maps to 400). */
export class AuthConfigError extends Error {}
