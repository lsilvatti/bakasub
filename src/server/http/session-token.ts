import { createHmac, randomBytes } from 'node:crypto'
import { RevokedSessions } from './revoked-sessions'
import { timingSafeEqualText } from './secret-compare'

const DEFAULT_TTL_MS = 7 * 24 * 60 * 60 * 1000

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
 * - Signing out one browser is remembered (`RevokedSessions`, saved in `/config` on the server)
 *   until the cookie would have expired anyway, restart or not.
 */
export class SignedSessions {
  private readonly revoked: RevokedSessions
  private readonly ttlMs: number
  private readonly now: () => number

  constructor(
    private readonly keys: {
      secret: () => string
      stamp: () => string
      /** Epoch ms: cookies issued before it are refused (`0` = none). */
      notBefore: () => number
    },
    o: { ttlMs?: number; now?: () => number; revoked?: RevokedSessions } = {}
  ) {
    this.ttlMs = o.ttlMs ?? DEFAULT_TTL_MS
    this.now = o.now ?? (() => Date.now())
    this.revoked = o.revoked ?? RevokedSessions.memory()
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

  /** Refuses every copy of this session at once; resolves when the refusal is saved. */
  revoke(token: string | undefined): Promise<void> {
    const parsed = this.check(token)
    if (!parsed) return Promise.resolve()
    const now = this.now()
    // A renewed copy of this session may outlive the presented one: refuse the nonce for a full
    // lifetime from now, past which every copy has expired.
    return this.revoked.add(parsed.nonce, now + this.ttlMs, now)
  }

  private check(token: string | undefined): ParsedToken | null {
    const parsed = this.parse(token)
    if (!parsed) return null
    const now = this.now()
    if (parsed.issuedAt + this.ttlMs <= now) return null
    if (parsed.issuedAt < this.keys.notBefore()) return null
    if (this.revoked.has(parsed.nonce, now)) return null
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
