import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

/** Per-process HMAC key so constant-time comparisons never leak the secret's length. */
const COMPARE_KEY = randomBytes(32)

/** Constant-time equality for arbitrary-length secrets via fixed-size HMAC-SHA256 digests. */
export function timingSafeEqualText(a: string, b: string): boolean {
  const da = createHmac('sha256', COMPARE_KEY).update(a, 'utf8').digest()
  const db = createHmac('sha256', COMPARE_KEY).update(b, 'utf8').digest()
  return timingSafeEqual(da, db)
}
