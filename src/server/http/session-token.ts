import { createHmac, randomBytes } from 'node:crypto'
import { timingSafeEqualText } from './secret-compare'

const DEFAULT_TTL_MS = 30 * 24 * 60 * 60 * 1000
/** Logged-out sessions kept refused until they expire; past this, the oldest are forgotten. */
const MAX_REVOKED = 4096

/**
 * Stateless session cookies: `v1.<expiry>.<nonce>.<signature>`, signed with the secret of
 * `auth.json` and the current credential stamp. A restart keeps everyone signed in; changing the
 * method, the user or the password (new stamp) or the secret signs everyone out. Sign-out is
 * remembered in memory until the cookie would have expired anyway.
 */
export class SignedSessions {
  private readonly revoked = new Map<string, number>()
  private readonly ttlMs: number
  private readonly now: () => number

  constructor(
    private readonly keys: { secret: () => string; stamp: () => string },
    o: { ttlMs?: number; now?: () => number } = {}
  ) {
    this.ttlMs = o.ttlMs ?? DEFAULT_TTL_MS
    this.now = o.now ?? (() => Date.now())
  }

  get maxAgeSeconds(): number {
    return Math.floor(this.ttlMs / 1000)
  }

  issue(): string {
    const expires = (this.now() + this.ttlMs).toString(36)
    const nonce = randomBytes(16).toString('base64url')
    return `v1.${expires}.${nonce}.${this.sign(expires, nonce)}`
  }

  verify(token: string | undefined): boolean {
    const parsed = this.parse(token)
    if (!parsed) return false
    if (parsed.expiresAt <= this.now()) return false
    if (this.revoked.has(parsed.nonce)) return false
    return timingSafeEqualText(parsed.signature, this.sign(parsed.expires, parsed.nonce))
  }

  revoke(token: string | undefined): void {
    const parsed = this.parse(token)
    if (!parsed || !this.verify(token)) return
    const now = this.now()
    for (const [nonce, expiresAt] of this.revoked) if (expiresAt <= now) this.revoked.delete(nonce)
    while (this.revoked.size >= MAX_REVOKED) {
      const oldest = this.revoked.keys().next().value
      if (oldest === undefined) break
      this.revoked.delete(oldest)
    }
    this.revoked.set(parsed.nonce, parsed.expiresAt)
  }

  private sign(expires: string, nonce: string): string {
    return createHmac('sha256', this.keys.secret())
      .update(`v1.${expires}.${nonce}.${this.keys.stamp()}`)
      .digest('base64url')
  }

  private parse(
    token: string | undefined
  ): { expires: string; expiresAt: number; nonce: string; signature: string } | null {
    if (!token || token.length > 256) return null
    const [version, expires, nonce, signature, extra] = token.split('.')
    if (version !== 'v1' || !expires || !nonce || !signature || extra !== undefined) return null
    const expiresAt = parseInt(expires, 36)
    return Number.isSafeInteger(expiresAt) ? { expires, expiresAt, nonce, signature } : null
  }
}
