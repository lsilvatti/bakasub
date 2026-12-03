import { createHmac, randomBytes } from 'node:crypto'
import { timingSafeEqualText } from './secret-compare'

const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000
/** Logged-out sessions kept refused until they expire; past this, the oldest are forgotten. */
const MAX_REVOKED = 4096

interface ParsedToken {
  issued: string
  issuedAt: number
  nonce: string
  signature: string
}

/**
 * Stateless session cookies: `v2.<issued at>.<nonce>.<signature>`, signed with the secret of
 * `auth.json` and the current credential stamp, valid for `ttlMs` after they were issued.
 *
 * - A restart keeps everyone signed in; changing the method, the user or the password (new
 *   stamp) or the secret signs everyone out.
 * - "Sign out everywhere" moves `notBefore` (saved in `auth.json`): any cookie issued earlier is
 *   refused, restart or not.
 * - Sliding: past half of its life, a cookie in use is swapped for a new one (`renewal`) with the
 *   same nonce, so signing out still refuses every copy of that session.
 * - Signing out one browser is remembered in memory until the cookie would have expired anyway.
 */
export class SignedSessions {
  private readonly revoked = new Map<string, number>()
  private readonly ttlMs: number
  private readonly now: () => number

  constructor(
    private readonly keys: {
      secret: () => string
      stamp: () => string
      /** Epoch ms: cookies issued before it are refused (`0` = none). */
      notBefore: () => number
    },
    o: { ttlMs?: number; now?: () => number } = {}
  ) {
    this.ttlMs = o.ttlMs ?? DEFAULT_TTL_MS
    this.now = o.now ?? (() => Date.now())
  }

  get maxAgeSeconds(): number {
    return Math.floor(this.ttlMs / 1000)
  }

  issue(nonce: string = randomBytes(16).toString('base64url')): string {
    const issued = this.now().toString(36)
    return `v2.${issued}.${nonce}.${this.sign(issued, nonce)}`
  }

  verify(token: string | undefined): boolean {
    return this.check(token) !== null
  }

  /**
   * A new cookie for the same session when `token` is valid and past half of its life; `null`
   * when it is invalid or still young.
   */
  renewal(token: string | undefined): string | null {
    const parsed = this.check(token)
    if (!parsed || this.now() - parsed.issuedAt < this.ttlMs / 2) return null
    return this.issue(parsed.nonce)
  }

  revoke(token: string | undefined): void {
    const parsed = this.check(token)
    if (!parsed) return
    const now = this.now()
    for (const [nonce, until] of this.revoked) if (until <= now) this.revoked.delete(nonce)
    while (this.revoked.size >= MAX_REVOKED) {
      const oldest = this.revoked.keys().next().value
      if (oldest === undefined) break
      this.revoked.delete(oldest)
    }
    // A renewed copy of this session may outlive the presented one: refuse the nonce for a full
    // lifetime from now, past which every copy has expired.
    this.revoked.set(parsed.nonce, now + this.ttlMs)
  }

  private check(token: string | undefined): ParsedToken | null {
    const parsed = this.parse(token)
    if (!parsed) return null
    const now = this.now()
    if (parsed.issuedAt + this.ttlMs <= now) return null
    if (parsed.issuedAt < this.keys.notBefore()) return null
    if (this.revoked.has(parsed.nonce)) return null
    return timingSafeEqualText(parsed.signature, this.sign(parsed.issued, parsed.nonce))
      ? parsed
      : null
  }

  private sign(issued: string, nonce: string): string {
    return createHmac('sha256', this.keys.secret())
      .update(`v2.${issued}.${nonce}.${this.keys.stamp()}`)
      .digest('base64url')
  }

  /** `v1` cookies (no issue time) are refused: they cannot be checked against `notBefore`. */
  private parse(token: string | undefined): ParsedToken | null {
    if (!token || token.length > 256) return null
    const [version, issued, nonce, signature, extra] = token.split('.')
    if (version !== 'v2' || !issued || !nonce || !signature || extra !== undefined) return null
    const issuedAt = parseInt(issued, 36)
    return Number.isSafeInteger(issuedAt) ? { issued, issuedAt, nonce, signature } : null
  }
}
