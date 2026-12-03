import { randomBytes } from 'node:crypto'

/** What `registerAuth` needs from the web login token. */
export interface AdminTokenSource {
  current(): string
  /** `true` when `BAKASUB_ADMIN_TOKEN` sets it: the web UI cannot replace it. */
  readonly fixed: boolean
  /** Replaces the token (vault-backed only) and returns the new one. */
  rotate(): Promise<string>
}

export interface AdminTokenVault {
  get(name: 'server.adminToken'): Promise<string | null>
  set(name: 'server.adminToken', value: string): Promise<void>
}

export type AdminTokenOrigin = 'env' | 'vault' | 'generated'

/** Length `BAKASUB_ADMIN_TOKEN` must reach; the generated token has exactly this many characters. */
export const ADMIN_TOKEN_MIN_LENGTH = 64

/** 48 random bytes = 64 base64url characters (384 bits). */
const generate = (): string => randomBytes(48).toString('base64url')

/**
 * The web login token: `BAKASUB_ADMIN_TOKEN` when set (fixed), else the one saved in the vault,
 * else a random one generated and saved on first boot. Every value goes through `onSecret`
 * (the log redactor); the caller prints the first-boot one on stdout only.
 */
export class AdminToken implements AdminTokenSource {
  private constructor(
    private token: string,
    readonly fixed: boolean,
    private readonly vault: AdminTokenVault,
    private readonly onSecret: (value: string) => void
  ) {}

  static async open(o: {
    configured: string | null
    vault: AdminTokenVault
    onSecret: (value: string) => void
  }): Promise<{ admin: AdminToken; origin: AdminTokenOrigin }> {
    const make = (token: string, fixed: boolean): AdminToken => {
      o.onSecret(token)
      return new AdminToken(token, fixed, o.vault, o.onSecret)
    }
    if (o.configured) return { admin: make(o.configured, true), origin: 'env' }
    const stored = await o.vault.get('server.adminToken')
    if (stored) return { admin: make(stored, false), origin: 'vault' }
    const generated = generate()
    await o.vault.set('server.adminToken', generated)
    return { admin: make(generated, false), origin: 'generated' }
  }

  current(): string {
    return this.token
  }

  async rotate(): Promise<string> {
    if (this.fixed) throw new Error('admin token is set by BAKASUB_ADMIN_TOKEN')
    const next = generate()
    this.onSecret(next)
    await this.vault.set('server.adminToken', next)
    this.token = next
    return next
  }
}

/** A token that never changes (tests, or a host that manages it elsewhere). */
export function fixedAdminToken(token: string): AdminTokenSource {
  return {
    current: () => token,
    fixed: true,
    rotate: () => Promise.reject(new Error('admin token is fixed'))
  }
}
